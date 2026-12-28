/* Interface tactile : saisie, affichage des résultats, fichiers. */
"use strict";
{
  const $ = id => document.getElementById(id);
  const { nombre, echapper } = Dessin;
  const COLLECTIONS = ["noeuds", "sections", "barres", "charges_noeuds", "charges_reparties", "charges_ponctuelles"];
  const NOMMEES = ["noeuds", "sections", "barres"];
  const VUES = ["Modèle", "N", "V", "M", "Déformée"];
  const ONGLETS = ["Données", "Résultats", "Forces", "Comparer"];
  const CLE = "calcul-structures";

  // Description des formulaires : [clé, libellé, type] ; type = "nombre" ou liste de choix
  const noms = c => () => Object.keys(st[c]);
  const FORMULAIRES = {
    noeuds: { titre: "Noeuds", un: "un noeud", champs: [
      ["x", "X (m)", "nombre"], ["y", "Y (m)", "nombre"], ["appui", "Appui", () => Object.keys(Calcul.APPUIS)]],
      resume: n => `(${ecrire(n.x)} ; ${ecrire(n.y)}) m${n.appui === "Libre" ? "" : ", " + n.appui.toLowerCase()}` },
    sections: { titre: "Sections", un: "une section", champs: [
      ["E", "Module d'Young E (GPa)", "nombre"], ["A", "Aire A (cm²)", "nombre"], ["I", "Inertie I (cm⁴)", "nombre"]],
      resume: s => `E ${ecrire(s.E)} GPa, A ${ecrire(s.A)} cm², I ${ecrire(s.I)} cm⁴` },
    barres: { titre: "Barres", un: "une barre", champs: [
      ["debut", "Origine", noms("noeuds")], ["fin", "Extrémité", noms("noeuds")],
      ["section", "Section", noms("sections")], ["liaison", "Liaison", () => Object.keys(Calcul.LIAISONS)]],
      resume: b => `${b.debut} → ${b.fin}, ${b.section}${b.liaison === "Rigide - rigide" ? "" : ", " + b.liaison.toLowerCase()}` },
    charges_noeuds: { titre: "Charges sur les noeuds", un: "une charge de noeud", champs: [
      ["noeud", "Noeud", noms("noeuds")], ["fx", "Fx (kN), positif vers la droite", "nombre"],
      ["fy", "Fy (kN), négatif vers le bas", "nombre"], ["m", "Moment (kN.m), positif sens trigonométrique", "nombre"]],
      nom: c => c.noeud, resume: c => `Fx ${ecrire(c.fx)} kN, Fy ${ecrire(c.fy)} kN, M ${ecrire(c.m)} kN.m` },
    charges_reparties: { titre: "Charges réparties", un: "une charge répartie", champs: [
      ["barre", "Barre", noms("barres")], ["q1", "q à l'origine (kN/m), négatif vers le bas", "nombre"],
      ["q2", "q à l'extrémité (kN/m)", "nombre"], ["direction", "Direction", () => Calcul.DIRECTIONS]],
      nom: c => c.barre, resume: c => `${c.q1 === c.q2 ? ecrire(c.q1) : `${ecrire(c.q1)} à ${ecrire(c.q2)}`} kN/m, ${c.direction}` },
    charges_ponctuelles: { titre: "Forces sur les barres", un: "une force sur une barre", champs: [
      ["barre", "Barre", noms("barres")], ["p", "P (kN), négatif vers le bas", "nombre"],
      ["a", "Distance à l'origine a (m)", "nombre"], ["direction", "Direction", () => Calcul.DIRECTIONS]],
      nom: c => c.barre, resume: c => `${ecrire(c.p)} kN à ${ecrire(c.a)} m, ${c.direction}` },
  };
  const ecrire = v => String(v).replace(".", ",");
  const copie = o => JSON.parse(JSON.stringify(o));
  const VIDE = { titre: "Nouvelle structure", noeuds: {}, sections: { IPE300: { E: 210, A: 53.8, I: 8356 } },
                 barres: {}, charges_noeuds: [], charges_reparties: [], charges_ponctuelles: [] };

  // ------------------------------------------------------------------ État
  let st = copie(EXEMPLES.at(-1).structure), references = [];
  let vue = "M", onglet = "Données", historique = [];
  let mef = null, forces = null, erreur = "", trace = null, edition = null;

  /** Contrôle un fichier venu de l'extérieur et n'en garde que les champs connus. */
  function normaliser(d) {
    const refus = m => { throw new Error(m); };
    if (!d || typeof d !== "object") refus("Ce texte n'est pas une structure.");
    const s = { titre: String(d.titre ?? "Sans titre") };
    for (const c of COLLECTIONS) {
      const source = d[c] ?? (NOMMEES.includes(c) ? refus(`Il manque « ${c} ».`) : []);
      const lire = o => Object.fromEntries(FORMULAIRES[c].champs.map(([cle, , type]) => {
        const v = o?.[cle] ?? { liaison: "Rigide - rigide", appui: "Libre", direction: "Y global", fx: 0, fy: 0, m: 0 }[cle];
        if (v === undefined || (type === "nombre") !== (typeof v === "number")) refus(`Valeur incorrecte : ${c}, ${cle}.`);
        return [cle, v];
      }));
      s[c] = NOMMEES.includes(c)
        ? Object.fromEntries(Object.entries(source).map(([nom, o]) => [nom, lire(o)]))
        : Array.from(source, lire);
    }
    return s;
  }

  function memoriser() {
    try { localStorage.setItem(CLE, JSON.stringify(st)); } catch { /* stockage indisponible */ }
  }

  /** Applique une modification, avec retour arrière possible. */
  function modifier(action) {
    historique.push(JSON.stringify([st, references]));
    if (historique.length > 50) historique.shift();
    action();
    actualiser();
  }

  function remplacer(s, refs = []) {
    modifier(() => { st = s; references = refs; vue = Object.keys(s.barres).length ? vue : "Modèle"; });
  }

  function calculer() {
    mef = forces = null;
    erreur = "";
    if (!Object.keys(st.barres).length) return;
    try {
      mef = Calcul.calculerMEF(st);
      forces = Calcul.calculerForces(st);
    } catch (e) {
      mef = forces = null;
      erreur = e instanceof Calcul.ErreurModele ? e.message : `Erreur inattendue : ${e.message}`;
    }
  }

  // ------------------------------------------------------------- Affichage
  function actualiser() {
    memoriser();
    calculer();
    if (document.activeElement !== $("titre")) $("titre").value = st.titre;
    $("annuler").disabled = !historique.length;
    $("erreur").hidden = !erreur;
    $("erreur").textContent = erreur;
    dessiner();
    afficherOnglet();
  }

  const boutons = (id, liste, actif, bloques = []) => {
    $(id).innerHTML = liste.map(v => `<button type="button" data-v="${v}" aria-pressed="${v === actif}"${bloques.includes(v) ? " disabled" : ""}>${v}</button>`).join("");
  };

  /** Structure sans les éléments incomplets, pour dessiner pendant la saisie. */
  function dessinable() {
    const s = { ...st };
    s.barres = Object.fromEntries(Object.entries(st.barres).filter(([, b]) => {
      const n1 = st.noeuds[b.debut], n2 = st.noeuds[b.fin];
      return n1 && n2 && Math.hypot(n1.x - n2.x, n1.y - n2.y) > 1e-9;
    }));
    s.charges_noeuds = st.charges_noeuds.filter(c => s.noeuds[c.noeud]);
    s.charges_reparties = st.charges_reparties.filter(c => s.barres[c.barre]);
    s.charges_ponctuelles = st.charges_ponctuelles.filter(c => s.barres[c.barre]);
    return s;
  }

  function resultatAffiche() {
    if ($("methode").value === "Éléments finis") return mef;
    const i = $("etat").selectedIndex;
    return i > 0 && "NVM".includes(vue) ? forces.etatIsostatique(i - 1) : forces;
  }

  function dessiner() {
    const effective = mef ? vue : "Modèle";
    boutons("vues", VUES, effective, mef ? [] : VUES.slice(1));

    const diagramme = "NVM".includes(effective);
    $("reglages").hidden = effective === "Modèle";
    const etats = !forces ? [] : ["Solution", "État 0 : charges seules",
      ...forces.details.hyperstatiques.map((h, i) => `État ${i + 1} : ${h} = 1`)];
    $("bloc-etat").hidden = !diagramme || $("methode").value !== "Méthode des forces";
    if ($("etat").dataset.liste !== etats.join("|")) {
      $("etat").dataset.liste = etats.join("|");
      $("etat").innerHTML = etats.map(e => `<option>${echapper(e)}</option>`).join("");
    }
    const r = effective === "Modèle" ? null : resultatAffiche();
    trace = Dessin.tracer($("svg"), r ? st : dessinable(), effective, r);
    $("legende").textContent = legende(effective, r);
  }

  function legende(v, r) {
    if (v === "Modèle") return Object.keys(st.noeuds).length ? "Touchez un noeud ou une barre pour le modifier." : "";
    if (v === "Déformée") return trace ? `Déplacement maximal ${nombre(trace.maxi * 1e3, 3)} mm, dessin amplifié ${Math.round(trace.ampli)} fois.` : "";
    const k = "NVM".indexOf(v), unite = v === "M" ? "kN.m" : "kN";
    let min = [Infinity], max = [-Infinity];
    for (const b of Object.keys(st.barres)) {
      const [a, c] = r.extremes(b)[k];
      if (a < min[0]) min = [a, b];
      if (c > max[0]) max = [c, b];
    }
    return `${v} max ${nombre(max[0], 2)} ${unite} (barre ${max[1]}), min ${nombre(min[0], 2)} ${unite} (barre ${min[1]}). Touchez une barre pour lire une valeur.`;
  }

  const tableau = (entetes, lignes, classe = "") => `<div class="scroll"><table class="${classe}"><thead><tr>${
    entetes.map(e => `<th scope="col">${echapper(e)}</th>`).join("")}</tr></thead><tbody>${
    lignes.map(l => `<tr>${l.map(c => `<td>${echapper(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;

  function pageDonnees() {
    return COLLECTIONS.map(c => {
      const f = FORMULAIRES[c];
      const lignes = Object.entries(st[c]).map(([cle, o]) =>
        `<li><button type="button" data-collection="${c}" data-cle="${echapper(cle)}"><b>${echapper(f.nom ? f.nom(o) : cle)}</b><span>${echapper(f.resume(o))}</span></button></li>`);
      return `<div class="entete"><h2>${f.titre}</h2><button type="button" data-collection="${c}" aria-label="Ajouter ${f.un}">Ajouter</button></div>`
        + (lignes.length ? `<ul class="liste">${lignes.join("")}</ul>` : `<p class="vide">Aucune</p>`.replace("Aucune", c === "noeuds" ? "Aucun" : "Aucune"));
    }).join("");
  }

  function pageResultats() {
    const r = $("methode").value === "Éléments finis" ? mef : forces;
    const n = Object.keys(st.noeuds), R = r.residuEquilibre();
    return `<p class="note">Méthode affichée : ${r.methode}.</p>
      <h2>Déplacements (mm, mrad)</h2>` + tableau(["Noeud", "ux", "uy", "rz"],
        n.map(k => [k, ...r.deplacement(k).map(v => nombre(v * 1e3, 4))]))
      + "<h2>Réactions d'appui (kN, kN.m)</h2>" + tableau(["Noeud", "Rx", "Ry", "Mz"],
        n.filter(k => st.noeuds[k].appui !== "Libre").map(k => [k, ...r.reaction(k).map(v => nombre(v))]))
      + "<h2>Efforts dans les barres (kN, kN.m)</h2>" + tableau(
        ["Barre", "N orig.", "N extr.", "V orig.", "V extr.", "M orig.", "M extr.", "M min", "M max"],
        Object.keys(st.barres).map(b => {
          const o = r.efforts(b, 0), e = r.efforts(b, r.charges[b].L), m = r.extremes(b)[2];
          return [b, ...[0, 1, 2].flatMap(k => [o[k], e[k]]), ...m].map((v, i) => (i ? nombre(v) : v));
        }))
      + `<p class="note">Équilibre global : somme FX = ${R[0].toExponential(1)} kN, somme FY = ${R[1].toExponential(1)} kN, somme M = ${R[2].toExponential(1)} kN.m.</p>`
      + `<button type="button" id="copier-resultats">Copier ces résultats</button> <span class="note" id="copie-faite" role="status"></span>`;
  }

  function pageForces() {
    const d = forces.details, h = d.hyperstatiques.length;
    const debut = `<h2>Degré d'hyperstaticité : h = ${h}</h2><p>${d.inconnues.length} inconnues statiques, ${d.equations} équations d'équilibre.</p>`;
    if (!h) return debut + "<p>La structure est isostatique : l'équilibre suffit.</p>";
    return debut + "<h2>Inconnues hyperstatiques</h2>"
      + tableau(["Coupure", "Valeur (kN, kN.m)"], d.hyperstatiques.map((n, i) => [`X${i + 1} = ${n}`, nombre(d.X[i])]))
      + "<h2>Compatibilité : [δ]{X} = -{δ0}</h2>"
      + tableau(["", ...d.X.map((_, i) => `X${i + 1}`), "δ0"],
        d.delta.map((l, i) => [`X${i + 1}`, ...l.map(v => v.toExponential(3)), d.delta0[i].toExponential(3)]))
      + `<p class="note">Unités m, rad, kN, kN.m. Pour voir les états intermédiaires, choisissez « Méthode des forces » sous le dessin, puis un état.</p>`;
  }

  function lire(r, [quoi, nom, x]) {
    if ("NVM".includes(quoi)) return r.efforts(nom, x ?? 0)["NVM".indexOf(quoi)];
    if (quoi === "fleche") return r.deformee(nom, x)[1] * 1e3;
    if (quoi === "reaction") return r.reaction(nom)[x];
    return r.deplacement(nom)[2] * 1e3;
  }

  function pageComparer() {
    return "<h2>Écart entre les deux méthodes</h2>"
      + tableau(["Grandeur", "Valeur max", "Écart relatif"],
        Calcul.ecarts(mef, forces).map(([nom, maxi, , rel]) => [nom, nombre(maxi, 4), rel.toExponential(1)]), "large-nom")
      + "<h2>Écart à la solution exacte</h2>"
      + (references.length
        ? tableau(["Grandeur", "Exact", "MEF", "Forces"], references.map(r =>
          [r.libelle, nombre(r.valeur), nombre(lire(mef, r.lire)), nombre(lire(forces, r.lire))]), "large-nom")
        : `<p class="note">Pas de solution de référence pour cette structure. Ouvrez un cas connu avec Fichier, « Ouvrir un exemple ».</p>`);
  }

  function afficherOnglet() {
    boutons("onglets", ONGLETS, onglet);
    const page = { "Données": pageDonnees, "Résultats": pageResultats, "Forces": pageForces, "Comparer": pageComparer }[onglet];
    $("contenu").innerHTML = onglet === "Données" || mef ? page()
      : `<p class="vide">Pas de résultat : complétez d'abord les données.</p>`;
  }

  // --------------------------------------------------------------- Édition
  function nomLibre(c) {
    const pris = st[c];
    const candidats = c === "noeuds" ? [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"] : [];
    const prefixe = { noeuds: "N", sections: "S", barres: "" }[c];
    for (let i = 1; i <= 1000; i++) candidats.push(prefixe + i);
    return candidats.find(n => !Object.hasOwn(pris, n));
  }

  function valeursParDefaut(c) {
    const n = Object.keys(st.noeuds), b = Object.values(st.barres).at(-1), barre = Object.keys(st.barres).at(-1);
    const fin = b?.fin ?? n[0];
    return {
      noeuds: { x: 0, y: 0, appui: "Libre" },
      sections: { E: 210, A: 53.8, I: 8356 },
      barres: { debut: fin, fin: n[n.indexOf(fin) + 1] ?? n[0], section: b?.section ?? Object.keys(st.sections)[0], liaison: b?.liaison ?? "Rigide - rigide" },
      charges_noeuds: { noeud: n.at(-1), fx: 0, fy: -10, m: 0 },
      charges_reparties: { barre, q1: -10, q2: -10, direction: "Y global" },
      charges_ponctuelles: { barre, p: -10, a: 1, direction: "Y global" },
    }[c];
  }

  function editer(c, cle) {
    const f = FORMULAIRES[c], nommee = NOMMEES.includes(c), objet = cle === undefined ? valeursParDefaut(c) : st[c][cle];
    edition = { c, cle };
    $("editeur-titre").textContent = (cle === undefined ? "Ajouter " : "Modifier ") + f.un;
    $("supprimer").hidden = cle === undefined;
    $("editeur-erreur").textContent = "";
    const nom = nommee ? `<label for="champ-nom">Nom</label><input id="champ-nom" autocomplete="off" autocapitalize="off" value="${echapper(cle ?? nomLibre(c))}">` : "";
    // Le clavier numérique de l'iPhone n'a pas de signe moins : d'où le bouton ±
    $("champs").innerHTML = nom + f.champs.map(([k, libelle, type]) => {
      const id = `champ-${k}`, titre = `<label for="${id}">${echapper(libelle)}</label>`;
      if (type === "nombre")
        return `${titre}<div class="nombre"><button type="button" data-signe="${id}" aria-label="Changer le signe">±</button><input id="${id}" inputmode="decimal" autocomplete="off" value="${ecrire(objet[k])}"></div>`;
      const choix = type();
      if (objet[k] !== undefined && !choix.includes(objet[k])) choix.unshift(objet[k]);
      return `${titre}<select id="${id}">${choix.map(v => `<option${v === objet[k] ? " selected" : ""}>${echapper(v)}</option>`).join("")}</select>`;
    }).join("");
    $("editeur").showModal();
  }

  function valider() {
    const { c, cle } = edition, f = FORMULAIRES[c], objet = {};
    for (const [k, libelle, type] of f.champs) {
      const brut = $(`champ-${k}`).value.trim();
      objet[k] = type === "nombre" ? Number(brut.replace(",", ".").replace("−", "-")) : brut;
      if (!brut || Number.isNaN(objet[k])) return `${libelle} : ${type === "nombre" ? "entrez un nombre" : "faites un choix (ajoutez d'abord l'élément)"}.`;
    }
    if (!NOMMEES.includes(c)) {
      modifier(() => { if (cle === undefined) st[c].push(objet); else st[c][cle] = objet; references = []; });
      return "";
    }
    const nom = $("champ-nom").value.trim();
    if (!nom || nom === "__proto__") return "Entrez un nom.";
    if (nom !== cle && Object.hasOwn(st[c], nom)) return `Le nom « ${nom} » est déjà utilisé.`;
    modifier(() => {
      references = [];
      if (cle === undefined) { st[c][nom] = objet; return; }
      // On garde l'ordre, et un changement de nom suit partout
      st[c] = Object.fromEntries(Object.entries(st[c]).map(([k, v]) => (k === cle ? [nom, objet] : [k, v])));
      const suivre = (liste, ...champs) => Object.values(liste).forEach(o => champs.forEach(k => { if (o[k] === cle) o[k] = nom; }));
      if (c === "noeuds") { suivre(st.barres, "debut", "fin"); suivre(st.charges_noeuds, "noeud"); }
      if (c === "sections") suivre(st.barres, "section");
      if (c === "barres") { suivre(st.charges_reparties, "barre"); suivre(st.charges_ponctuelles, "barre"); }
    });
    return "";
  }

  /** Supprime un élément et ce qui en dépend (barres d'un noeud, charges d'une barre). */
  function supprimer() {
    const { c, cle } = edition;
    modifier(() => {
      references = [];
      if (!NOMMEES.includes(c)) { st[c].splice(cle, 1); return; }
      delete st[c][cle];
      if (c === "noeuds") {
        st.charges_noeuds = st.charges_noeuds.filter(x => x.noeud !== cle);
        for (const [k, b] of Object.entries(st.barres)) if (b.debut === cle || b.fin === cle) delete st.barres[k];
      }
      for (const l of ["charges_reparties", "charges_ponctuelles"]) st[l] = st[l].filter(x => st.barres[x.barre]);
    });
  }

  // ------------------------------------------------------------- Événements
  $("vues").addEventListener("click", e => {
    const v = e.target.dataset.v;
    if (v) { vue = v; dessiner(); }
  });
  $("onglets").addEventListener("click", e => {
    const v = e.target.dataset.v;
    if (v) { onglet = v; afficherOnglet(); }
  });
  $("methode").addEventListener("change", () => { dessiner(); if (onglet === "Résultats") afficherOnglet(); });
  $("etat").addEventListener("change", dessiner);
  $("titre").addEventListener("change", e => modifier(() => { st.titre = e.target.value.trim() || "Sans titre"; }));
  $("annuler").addEventListener("click", () => {
    if (!historique.length) return;
    [st, references] = JSON.parse(historique.pop());
    actualiser();
  });

  $("contenu").addEventListener("click", async e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "copier-resultats") {
      const lignes = [...$("contenu").querySelectorAll("h2, tr, p.note")].map(x =>
        x.tagName === "TR" ? [...x.cells].map(c => c.textContent).join("\t") : (x.tagName === "H2" ? "\n" : "") + x.textContent);
      $("copie-faite").textContent = await copier(st.titre + "\n" + lignes.join("\n")) ? "Copié." : "Copie refusée par le navigateur.";
    } else if (b.dataset.collection) {
      const c = b.dataset.collection, cle = b.dataset.cle;
      editer(c, cle === undefined || NOMMEES.includes(c) ? cle : Number(cle));
    }
  });

  $("champs").addEventListener("click", e => {
    const champ = $(e.target.dataset.signe);
    if (champ) champ.value = /^[-−]/.test(champ.value) ? champ.value.slice(1) : "-" + champ.value;
  });
  $("editeur").querySelector("form").addEventListener("submit", e => {
    e.preventDefault();
    const message = valider();
    $("editeur-erreur").textContent = message;
    if (!message) $("editeur").close();
  });
  $("supprimer").addEventListener("click", () => { supprimer(); $("editeur").close(); });
  document.querySelectorAll(".fermer").forEach(b => b.addEventListener("click", () => b.closest("dialog").close()));

  // Toucher le dessin : modifier un élément (Modèle) ou lire N, V, M (diagrammes)
  const position = e => { const b = $("svg").getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  $("svg").addEventListener("click", e => {
    if (!trace || (mef && vue !== "Modèle")) return;
    const [x, y] = position(e);
    const [nom, d] = Object.entries(st.noeuds).map(([k, n]) => {
      const p = trace.repere.point(n.x, n.y);
      return [k, Math.hypot(p[0] - x, p[1] - y)];
    }).sort((a, b) => a[1] - b[1])[0];
    if (d < 24) { editer("noeuds", nom); return; }
    const b = Dessin.barreTouchee(dessinable(), trace.repere, x, y);
    if (b && b.distance < 24) editer("barres", b.nom);
  });
  function lireValeur(e) {
    if (!trace || !mef || vue === "Modèle") return;
    const b = Dessin.barreTouchee(st, trace.repere, ...position(e));
    if (b.distance > 60) return;
    const r = resultatAffiche(), [N, V, M] = r.efforts(b.nom, b.x), [cx, cy] = trace.repere.surBarre(b.nom, b.x);
    $("curseur").innerHTML = `<circle cx="${cx}" cy="${cy}" r="6" fill="var(--charge)" stroke="var(--fond)" stroke-width="2"/>`;
    const d = vue === "Déformée" ? r.deformee(b.nom, b.x) : null;
    $("legende").textContent = `Barre ${b.nom}, x = ${nombre(b.x, 2)} m : ` + (d
      ? `déplacement axial ${nombre(d[0] * 1e3, 3)} mm, transversal ${nombre(d[1] * 1e3, 3)} mm.`
      : `N = ${nombre(N, 2)} kN, V = ${nombre(V, 2)} kN, M = ${nombre(M, 2)} kN.m.`);
  }
  $("svg").addEventListener("pointerdown", lireValeur);
  $("svg").addEventListener("pointermove", e => { if (e.pointerType !== "mouse" || e.buttons) lireValeur(e); });

  // --------------------------------------------------------------- Fichiers
  async function copier(texte) {
    try { await navigator.clipboard.writeText(texte); return true; } catch { return false; }
  }
  const message = t => { $("fichier-message").textContent = t; };
  const ouvrirTexte = texte => {
    try {
      remplacer(normaliser(JSON.parse(texte)));
      $("fichier").close();
    } catch (e) {
      message(e instanceof SyntaxError ? "Ce texte n'est pas un fichier de structure." : e.message);
    }
  };
  $("exemple").innerHTML = `<option value="">Choisir…</option>` + EXEMPLES.map((e, i) => `<option value="${i}">${echapper(e.structure.titre)}</option>`).join("");
  $("ouvrir-fichier").addEventListener("click", () => {
    message("");
    $("exemple").value = "";
    $("import").value = "";
    $("donnees").value = JSON.stringify(st, null, 2);
    $("fichier").showModal();
  });
  $("exemple").addEventListener("change", e => {
    const ex = EXEMPLES[e.target.value];
    if (ex) { remplacer(copie(ex.structure), ex.references); $("fichier").close(); }
  });
  $("nouveau").addEventListener("click", () => { remplacer(copie(VIDE)); onglet = "Données"; afficherOnglet(); $("fichier").close(); });
  $("import").addEventListener("change", async e => { if (e.target.files[0]) ouvrirTexte(await e.target.files[0].text()); });
  $("charger").addEventListener("click", () => ouvrirTexte($("donnees").value));
  $("copier").addEventListener("click", async () => {
    if (await copier($("donnees").value)) message("Copié.");
    else { $("donnees").select(); message("Texte sélectionné : copiez-le avec le menu du téléphone."); }
  });
  // Dans une page intégrée, les téléchargements et le mode hors connexion sont interdits
  const autonome = window.top === window;
  $("telecharger").hidden = !autonome;
  $("telecharger").addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(st, null, 2)], { type: "application/json" }));
    a.download = st.titre.replace(/[\\/:*?"<>|]/g, "-") + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  if (autonome && "serviceWorker" in navigator && location.protocol.startsWith("http"))
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

  // -------------------------------------------------------------- Démarrage
  try {
    const garde = localStorage.getItem(CLE);
    if (garde) st = normaliser(JSON.parse(garde));
  } catch { /* on garde l'exemple */ }
  const observateur = new ResizeObserver(() => dessiner());
  actualiser();
  observateur.observe($("svg"));
}
