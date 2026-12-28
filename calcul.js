/* Calcul des structures planes, version JavaScript.

   Traduction fidèle des modules Python (modele, charges, mef, forces,
   resultats) : mêmes formules, mêmes noms, mêmes unités (m, kN, kN.m).
   tests/test_web.py vérifie que les deux versions donnent les mêmes résultats.
   Seule différence : JavaScript range les noms purement numériques par ordre
   croissant, ce qui peut changer le choix des inconnues hyperstatiques. */
"use strict";

const Calcul = (() => {
  // ---------------------------------------------------------------- Modèle
  class ErreurModele extends Error {}

  const APPUIS = {
    "Libre": [false, false, false],
    "Encastrement": [true, true, true],
    "Articulation": [true, true, false],
    "Appui simple (uy bloqué)": [false, true, false],
    "Appui simple (ux bloqué)": [true, false, false],
    "Glissière (uy et rz bloqués)": [false, true, true],
    "Glissière (ux et rz bloqués)": [true, false, true],
  };
  const LIAISONS = {
    "Rigide - rigide": [false, false],
    "Articulée - rigide": [true, false],
    "Rigide - articulée": [false, true],
    "Barre de treillis": [true, true],
  };
  const DIRECTIONS = ["Y global", "X global", "y local", "x local"];
  const INSTABLE = "Structure instable (mécanisme) : vérifiez les appuis et les articulations.";

  function geometrie(s, nom) {
    const b = s.barres[nom], n1 = s.noeuds[b.debut], n2 = s.noeuds[b.fin];
    const dx = n2.x - n1.x, dy = n2.y - n1.y, L = Math.hypot(dx, dy);
    return { L, c: dx / L, s: dy / L };
  }

  function rigidites(s, nom) {
    const { E, A, I } = s.sections[s.barres[nom].section];
    return { EA: E * 1e6 * A * 1e-4, EI: E * 1e6 * I * 1e-8 };
  }

  /** Noeuds où toutes les barres sont articulées : leur rotation est sans objet. */
  function noeudsSansRotation(s) {
    const tenus = new Set();
    for (const b of Object.values(s.barres)) {
      const [debut, fin] = LIAISONS[b.liaison];
      if (!debut) tenus.add(b.debut);
      if (!fin) tenus.add(b.fin);
    }
    return new Set(Object.keys(s.noeuds).filter(n => !tenus.has(n)));
  }

  function verifier(s) {
    const refuser = m => { throw new ErreurModele(m); };
    const finis = (quoi, ...v) => v.every(Number.isFinite) || refuser(`Valeur numérique invalide (${quoi}).`);
    const a = (objet, cle) => Object.hasOwn(objet, cle);
    if (!Object.keys(s.barres).length) refuser("La structure ne contient aucune barre.");
    for (const [nom, n] of Object.entries(s.noeuds)) {
      finis(`noeud ${nom}`, n.x, n.y);
      if (!a(APPUIS, n.appui)) refuser(`Noeud ${nom} : appui « ${n.appui} » inconnu.`);
    }
    for (const [nom, x] of Object.entries(s.sections)) {
      finis(`section ${nom}`, x.E, x.A, x.I);
      if (Math.min(x.E, x.A, x.I) <= 0) refuser(`Section ${nom} : E, A et I doivent être positifs.`);
    }
    const relies = new Set();
    for (const [nom, b] of Object.entries(s.barres)) {
      for (const n of [b.debut, b.fin]) {
        if (!a(s.noeuds, n)) refuser(`Barre ${nom} : le noeud ${n} n'existe pas.`);
        relies.add(n);
      }
      if (!a(s.sections, b.section)) refuser(`Barre ${nom} : la section ${b.section} n'existe pas.`);
      if (!a(LIAISONS, b.liaison)) refuser(`Barre ${nom} : liaison « ${b.liaison} » inconnue.`);
      if (geometrie(s, nom).L < 1e-9) refuser(`Barre ${nom} : longueur nulle.`);
    }
    const isoles = Object.keys(s.noeuds).filter(n => !relies.has(n));
    if (isoles.length) refuser("Noeud(s) relié(s) à aucune barre : " + isoles.join(", "));
    const sansRotation = noeudsSansRotation(s);
    for (const c of s.charges_noeuds) {
      if (!a(s.noeuds, c.noeud)) refuser(`Charge sur le noeud ${c.noeud}, qui n'existe pas.`);
      finis(`charge du noeud ${c.noeud}`, c.fx, c.fy, c.m);
      if (c.m && sansRotation.has(c.noeud))
        refuser(`Noeud ${c.noeud} : un moment ne peut pas être appliqué là où toutes les barres sont articulées.`);
    }
    for (const c of [...s.charges_reparties, ...s.charges_ponctuelles]) {
      if (!a(s.barres, c.barre)) refuser(`Charge sur la barre ${c.barre}, qui n'existe pas.`);
      if (!DIRECTIONS.includes(c.direction)) refuser(`Barre ${c.barre} : direction « ${c.direction} » inconnue.`);
    }
    for (const c of s.charges_reparties) finis(`charge de la barre ${c.barre}`, c.q1, c.q2);
    for (const c of s.charges_ponctuelles) {
      finis(`charge de la barre ${c.barre}`, c.p, c.a);
      const { L } = geometrie(s, c.barre);
      if (c.a < 0 || c.a > L + 1e-3)  // 1 mm de tolérance pour les longueurs arrondies
        refuser(`Barre ${c.barre} : la charge à a = ${c.a} m est hors de la barre (L = ${L.toFixed(3)} m).`);
    }
  }

  // ------------------------------------------------------- Algèbre linéaire
  const zeros = (n, m) => Array.from({ length: n }, () => new Array(m).fill(0));
  const transposee = A => A[0].map((_, j) => A.map(l => l[j]));
  const produit = (A, B) => A.map(l => B[0].map((_, j) => l.reduce((t, v, k) => t + v * B[k][j], 0)));
  const appliquer = (A, x) => A.map(l => l.reduce((t, v, k) => t + v * x[k], 0));

  /** Résout A X = B (B : matrice) par élimination de Gauss avec pivot partiel. */
  function resoudre(A, B) {
    const n = A.length, M = A.map((l, i) => [...l, ...B[i]]);
    for (let k = 0; k < n; k++) {
      let p = k;
      for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i;
      [M[k], M[p]] = [M[p], M[k]];
      for (let i = k + 1; i < n; i++) {
        const f = M[i][k] / M[k][k];
        if (f) for (let j = k; j < M[i].length; j++) M[i][j] -= f * M[k][j];
      }
    }
    const X = zeros(n, B[0]?.length ?? 0);
    for (let i = n - 1; i >= 0; i--)
      for (let j = 0; j < X[i].length; j++) {
        let t = M[i][n + j];
        for (let k = i + 1; k < n; k++) t -= M[i][k] * X[k][j];
        X[i][j] = t / M[i][i];
      }
    return X;
  }
  const resoudreVecteur = (A, b) => resoudre(A, b.map(v => [v])).map(l => l[0]);

  // --------------------------------------------------------------- Charges
  /** Ramène a exactement au bout de la barre quand il n'en diffère que d'un arrondi. */
  const positionSurBarre = (a, L) => (a > L * (1 - 1e-9) ? L : a < L * 1e-9 ? 0 : a);

  /** Charges d'une barre dans son repère local : réparties px, py et forces [a, Px, Py]. */
  function chargesLocales(st, nom) {
    const { L, c, s } = geometrie(st, nom);
    const axes = { "X global": [c, -s], "Y global": [s, c], "x local": [1, 0], "y local": [0, 1] };
    const ch = { L, px: [0, 0], py: [0, 0], ponctuelles: [] };
    for (const q of st.charges_reparties) if (q.barre === nom) {
      const [ex, ey] = axes[q.direction];
      ch.px[0] += ex * q.q1; ch.px[1] += ex * q.q2;
      ch.py[0] += ey * q.q1; ch.py[1] += ey * q.q2;
    }
    for (const p of st.charges_ponctuelles) if (p.barre === nom) {
      const [ex, ey] = axes[p.direction];
      ch.ponctuelles.push([positionSurBarre(p.a, L), ex * p.p, ey * p.p]);
    }
    return ch;
  }

  const ajouter = (f, g) => g.forEach((v, i) => { f[i] += v; });

  /** Forces d'extrémité de la barre bi-appuyée (statique pure). */
  function reactionsBiAppuyee({ L, px: [p1, p2], py: [q1, q2], ponctuelles }) {
    const f = [-(p1 + p2) * L / 2, -(2 * q1 + q2) * L / 6, 0, 0, -(q1 + 2 * q2) * L / 6, 0];
    for (const [a, Px, Py] of ponctuelles) ajouter(f, [-Px, -Py * (L - a) / L, 0, 0, -Py * a / L, 0]);
    return f;
  }

  /** Forces d'extrémité de la barre bi-encastrée (formulaire). */
  function reactionsBiEncastree({ L, px: [p1, p2], py: [q1, q2], ponctuelles }) {
    const f = [
      -L * (2 * p1 + p2) / 6, -L * (7 * q1 + 3 * q2) / 20, -L * L * (3 * q1 + 2 * q2) / 60,
      -L * (p1 + 2 * p2) / 6, -L * (3 * q1 + 7 * q2) / 20, L * L * (2 * q1 + 3 * q2) / 60];
    for (const [a, Px, Py] of ponctuelles) {
      const b = L - a;
      ajouter(f, [
        -Px * b / L, -Py * b * b * (3 * a + b) / L ** 3, -Py * a * b * b / L ** 2,
        -Px * a / L, -Py * a * a * (a + 3 * b) / L ** 3, Py * a * a * b / L ** 2]);
    }
    return f;
  }

  function vecteurChargesNoeuds(s) {
    const noms = Object.keys(s.noeuds), P = new Array(3 * noms.length).fill(0);
    for (const c of s.charges_noeuds) {
      const i = 3 * noms.indexOf(c.noeud);
      P[i] += c.fx; P[i + 1] += c.fy; P[i + 2] += c.m;
    }
    return P;
  }

  /** T telle que u_local = T u_global. */
  const rotation = (c, s) => [
    [c, s, 0, 0, 0, 0], [-s, c, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0],
    [0, 0, 0, c, s, 0], [0, 0, 0, -s, c, 0], [0, 0, 0, 0, 0, 1]];

  function ddlBarre(s, nom) {
    const noms = Object.keys(s.noeuds), b = s.barres[nom];
    const i = 3 * noms.indexOf(b.debut), j = 3 * noms.indexOf(b.fin);
    return [i, i + 1, i + 2, j, j + 1, j + 2];
  }

  // ------------------------------------------------------- Éléments finis
  function rigiditePortique(EA, EI, L) {
    const a = EA / L, b = 12 * EI / L ** 3, c = 6 * EI / L ** 2, d = 4 * EI / L, e = 2 * EI / L;
    return [
      [a, 0, 0, -a, 0, 0], [0, b, c, 0, -b, c], [0, c, d, 0, -c, e],
      [-a, 0, 0, a, 0, 0], [0, -b, -c, 0, b, -c], [0, c, e, 0, -c, d]];
  }

  /** Élimine les rotations articulées (condensation statique). */
  function condenser(k, f, liberes) {
    for (const l of liberes) {
      const colonne = k.map(r => r[l] / k[l][l]), ligne = [...k[l]], fl = f[l];
      for (let i = 0; i < 6; i++) {
        f[i] -= colonne[i] * fl;
        for (let j = 0; j < 6; j++) k[i][j] -= colonne[i] * ligne[j];
      }
      for (let i = 0; i < 6; i++) k[l][i] = k[i][l] = 0;
      f[l] = 0;
    }
  }

  function element(st, nom) {
    const { L, c, s } = geometrie(st, nom), { EA, EI } = rigidites(st, nom);
    const ch = chargesLocales(st, nom), libere = LIAISONS[st.barres[nom].liaison];
    let k, f0 = reactionsBiEncastree(ch);
    if (libere[0] && libere[1]) {           // élément barre
      const a = EA / L;
      k = zeros(6, 6);
      k[0][0] = k[3][3] = a;
      k[0][3] = k[3][0] = -a;
      const g = reactionsBiAppuyee(ch);
      f0 = [f0[0], g[1], 0, f0[3], g[4], 0];
    } else {
      k = rigiditePortique(EA, EI, L);
      condenser(k, f0, [2, 5].filter((_, i) => libere[i]));
    }
    return { k, f0, T: rotation(c, s), ddl: ddlBarre(st, nom), ch };
  }

  function calculerMEF(s) {
    verifier(s);
    const noms = Object.keys(s.noeuds), n = 3 * noms.length;
    const sansRotation = noeudsSansRotation(s);

    // Assemblage de K et F
    const K = zeros(n, n), F = vecteurChargesNoeuds(s), elements = {};
    for (const nom of Object.keys(s.barres)) {
      const { k, f0, T, ddl } = elements[nom] = element(s, nom);
      const Tt = transposee(T), Ke = produit(produit(Tt, k), T), Fe = appliquer(Tt, f0);
      ddl.forEach((I, i) => {
        F[I] -= Fe[i];
        ddl.forEach((J, j) => { K[I][J] += Ke[i][j]; });
      });
    }

    // Appuis et résolution
    const libres = [];
    noms.forEach((nom, i) => APPUIS[s.noeuds[nom].appui].forEach((bloque, d) => {
      if (!bloque && !(d === 2 && sansRotation.has(nom))) libres.push(3 * i + d);
    }));
    const Kr = libres.map(i => libres.map(j => K[i][j]));
    verifierStabilite(Kr);
    const u = new Array(n).fill(0);
    resoudreVecteur(Kr, libres.map(i => F[i])).forEach((v, i) => { u[libres[i]] = v; });

    // Réactions et forces d'extrémité
    const reactions = appliquer(K, u).map((v, i) => v - F[i]);
    for (const i of libres) reactions[i] = 0;
    const forces = {}, charges = {};
    for (const [nom, { k, f0, T, ddl, ch }] of Object.entries(elements)) {
      forces[nom] = appliquer(k, appliquer(T, ddl.map(i => u[i]))).map((v, i) => v + f0[i]);
      charges[nom] = ch;
    }
    noms.forEach((nom, i) => {
      if (sansRotation.has(nom)) { u[3 * i + 2] = NaN; reactions[3 * i + 2] = 0; }
    });
    return new Resultats("Éléments finis", s, u, reactions, forces, charges, {});
  }

  /** Factorisation L D L' à pivot diagonal : un pivot nul révèle un mécanisme. */
  function verifierStabilite(K) {
    const n = K.length;
    if (K.some((l, i) => !(l[i] > 0))) throw new ErreurModele(INSTABLE);
    const M = K.map((l, i) => l.map((v, j) => v / Math.sqrt(K[i][i] * K[j][j])));
    const reste = K.map((_, i) => i);
    for (let e = 0; e < n; e++) {
      const p = reste.reduce((a, b) => (M[b][b] > M[a][a] ? b : a));
      if (M[p][p] < 1e-11) throw new ErreurModele(INSTABLE);
      reste.splice(reste.indexOf(p), 1);
      for (const i of reste) {
        const f = M[i][p] / M[p][p];
        for (const j of reste) M[i][j] -= f * M[p][j];
      }
    }
  }

  // ---------------------------------------------------- Méthode des forces
  /** Forces d'extrémité dues à N, Mo et Me unités (en colonnes). */
  const forcesExtremite = L => [
    [-1, 0, 0], [0, -1 / L, 1 / L], [0, -1, 0], [1, 0, 0], [0, 1 / L, -1 / L], [0, 0, 1]];

  /** Intégrales de Mohr entre états unités d'une barre. */
  const souplesseBarre = (EA, EI, L) => [
    [L / EA, 0, 0], [0, L / (3 * EI), L / (6 * EI)], [0, L / (6 * EI), L / (3 * EI)]];

  // Quadrature de Gauss à 4 points, exacte jusqu'au degré 7
  const GAUSS = [[-0.8611363115940526, 0.3478548451374538], [-0.3399810435848563, 0.6521451548625461],
                 [0.3399810435848563, 0.6521451548625461], [0.8611363115940526, 0.3478548451374538]];

  /** Intégrales de Mohr entre la barre bi-appuyée chargée et N, Mo, Me unités. */
  function deformationsCharges(ch, EA, EI) {
    const { L, px: [p1, p2], py: [q1, q2], ponctuelles } = ch, f = reactionsBiAppuyee(ch);
    const bornes = [...new Set([0, L, ...ponctuelles.map(p => p[0])])].sort((a, b) => a - b);
    const d = [0, 0, 0];
    for (let i = 0; i + 1 < bornes.length; i++) {
      const milieu = (bornes[i] + bornes[i + 1]) / 2, demi = (bornes[i + 1] - bornes[i]) / 2;
      for (const [t, poids] of GAUSS) {
        const x = milieu + demi * t, w = demi * poids;
        let N0 = -f[0] - p1 * x - (p2 - p1) * x * x / (2 * L);
        let M0 = f[1] * x + q1 * x * x / 2 + (q2 - q1) * x ** 3 / (6 * L);
        for (const [a, Px, Py] of ponctuelles) if (x > a) { N0 -= Px; M0 += Py * (x - a); }
        d[0] += w * N0 / EA;
        d[1] += w * M0 * (1 - x / L) / EI;
        d[2] += w * M0 * (x / L) / EI;
      }
    }
    return d;
  }

  /** Colonnes de A : [isostatiques, surabondantes], par élimination de Gauss. */
  function choisirIsostatique(A) {
    const M = A.map(l => [...l]), base = [], surabondantes = [];
    for (let col = 0; col < M[0].length; col++) {
      const r = base.length;
      if (r < M.length) {
        let p = r;
        for (let i = r + 1; i < M.length; i++) if (Math.abs(M[i][col]) > Math.abs(M[p][col])) p = i;
        if (Math.abs(M[p][col]) > 1e-9) {
          [M[r], M[p]] = [M[p], M[r]];
          for (let i = r + 1; i < M.length; i++) {
            const f = M[i][col] / M[r][col];
            if (f) for (let j = 0; j < M[i].length; j++) M[i][j] -= f * M[r][j];
          }
          base.push(col);
          continue;
        }
      }
      surabondantes.push(col);
    }
    if (base.length < M.length) throw new ErreurModele(INSTABLE);
    return [base, surabondantes];
  }

  function calculerForces(s) {
    verifier(s);
    const noms = Object.keys(s.noeuds), barres = Object.keys(s.barres), n = 3 * noms.length;
    const sansRotation = noeudsSansRotation(s);
    const equations = [];
    noms.forEach((nom, i) => [0, 1, 2].forEach(d => {
      if (!(d === 2 && sansRotation.has(nom))) equations.push(3 * i + d);
    }));

    // 1. Inconnues et équilibre des noeuds : A s = b
    const inconnues = [], colonnes = [], position = {}, charges = {}, geo = {};
    const b = vecteurChargesNoeuds(s);
    for (const nom of barres) {
      const g = geometrie(s, nom), ddl = ddlBarre(s, nom), Tt = transposee(rotation(g.c, g.s));
      geo[nom] = { L: g.L, ddl, Tt };
      charges[nom] = chargesLocales(s, nom);
      position[nom] = [];
      appliquer(Tt, reactionsBiAppuyee(charges[nom])).forEach((v, i) => { b[ddl[i]] -= v; });
    }
    ["N", "Mo", "Me"].forEach((libelle, locale) => {
      for (const nom of barres) {
        if (locale && LIAISONS[s.barres[nom].liaison][locale - 1]) continue;
        const { L, ddl, Tt } = geo[nom], col = new Array(n).fill(0);
        appliquer(Tt, forcesExtremite(L).map(l => l[locale])).forEach((v, i) => { col[ddl[i]] += v; });
        position[nom].push([inconnues.length, locale]);
        inconnues.push(`${libelle}(${nom})`);
        colonnes.push(col);
      }
    });
    const ddlReaction = new Map();
    noms.forEach((nom, i) => APPUIS[s.noeuds[nom].appui].forEach((bloque, d) => {
      if (!bloque || !equations.includes(3 * i + d)) return;
      const col = new Array(n).fill(0);
      col[3 * i + d] = -1;
      ddlReaction.set(3 * i + d, inconnues.length);
      inconnues.push(`${["Rx", "Ry", "Mz"][d]}(${nom})`);
      colonnes.push(col);
    }));
    const A = equations.map(e => colonnes.map(c => c[e])), m = inconnues.length;

    // 2-3. Hyperstaticité et structure isostatique associée
    const [base, hyper] = choisirIsostatique(A), h = hyper.length;
    const Aiso = A.map(l => base.map(c => l[c]));

    // 4. États 0, i et forces unités, résolus ensemble par équilibre seul
    const second = A.map((l, i) => [b[equations[i]], ...hyper.map(c => -l[c]),
                                    ...equations.map((_, j) => (i === j ? 1 : 0))]);
    const etats = zeros(m, 1 + h + equations.length);
    resoudre(Aiso, second).forEach((l, i) => { etats[base[i]] = l; });
    hyper.forEach((c, k) => { etats[c][1 + k] = 1; });
    const etat = k => etats.map(l => l[k]);
    const s0 = etat(0), S = hyper.map((_, k) => etat(1 + k));

    // 5. Souplesses : e = déformations associées à un état d'efforts
    const e0 = new Array(m).fill(0), souplesses = {};
    for (const nom of barres) {
      const { EA, EI } = rigidites(s, nom);
      souplesses[nom] = souplesseBarre(EA, EI, geo[nom].L);
      const d = deformationsCharges(charges[nom], EA, EI);
      for (const [r, l] of position[nom]) e0[r] = d[l];
    }
    const deformations = efforts => {
      const e = new Array(m).fill(0);
      for (const nom of barres)
        for (const [r, l] of position[nom])
          for (const [r2, l2] of position[nom]) e[r] += souplesses[nom][l][l2] * efforts[r2];
      return e;
    };
    const scalaire = (x, y) => x.reduce((t, v, i) => t + v * y[i], 0);
    const eS = S.map(deformations), e00 = deformations(s0).map((v, i) => v + e0[i]);
    const delta = S.map(si => eS.map(ej => scalaire(si, ej)));
    const delta0 = S.map(si => scalaire(si, e00));

    // 6-7. Compatibilité et superposition
    const X = h ? resoudreVecteur(delta, delta0.map(v => -v)) : [];
    const efforts = s0.map((v, i) => v + X.reduce((t, x, k) => t + x * S[k][i], 0));

    // 8. Déplacements par le théorème de la force unité
    const e = deformations(efforts).map((v, i) => v + e0[i]);
    const u = new Array(n).fill(NaN), reactions = new Array(n).fill(0);
    equations.forEach((ddl, k) => { u[ddl] = scalaire(etat(1 + h + k), e); });
    for (const [ddl, r] of ddlReaction) { u[ddl] = 0; reactions[ddl] = efforts[r]; }

    const forcesBarres = (v, avecCharges) => Object.fromEntries(barres.map(nom => {
      const q = [0, 0, 0];
      for (const [r, l] of position[nom]) q[l] = v[r];
      const f = appliquer(forcesExtremite(geo[nom].L), q);
      if (avecCharges) ajouter(f, reactionsBiAppuyee(charges[nom]));
      return [nom, f];
    }));
    return new Resultats("Méthode des forces", s, u, reactions, forcesBarres(efforts, true), charges, {
      inconnues, equations: equations.length, hyperstatiques: hyper.map(c => inconnues[c]),
      delta, delta0, X, etat0: forcesBarres(s0, true), etats: S.map(v => forcesBarres(v, false)),
    });
  }

  // -------------------------------------------------------- Post-traitement
  class Resultats {
    constructor(methode, structure, deplacements, reactions, forcesBarres, charges, details) {
      Object.assign(this, { methode, structure, deplacements, reactions, forcesBarres, charges, details });
    }
    _noeud(v, nom) {
      const i = 3 * Object.keys(this.structure.noeuds).indexOf(nom);
      return v.slice(i, i + 3);
    }
    deplacement(nom) { return this._noeud(this.deplacements, nom); }
    reaction(nom) { return this._noeud(this.reactions, nom); }

    /** [N, V, M] à l'abscisse x : équilibre du tronçon [0, x]. */
    efforts(nom, x) {
      const { L, px: [p1, p2], py: [q1, q2], ponctuelles } = this.charges[nom], f = this.forcesBarres[nom];
      let N = -f[0] - p1 * x - (p2 - p1) * x * x / (2 * L);
      let V = f[1] + q1 * x + (q2 - q1) * x * x / (2 * L);
      let M = -f[2] + f[1] * x + q1 * x * x / 2 + (q2 - q1) * x ** 3 / (6 * L);
      for (const [a, Px, Py] of ponctuelles)
        if ((x > a && a < L) || a === 0) { N -= Px; V += Py; M += Py * (x - a); }
      return [N, V, M];
    }

    /** Points de tracé, avec les sauts de V et les points où V s'annule. */
    abscisses(nom, n = 61) {
      const { L, ponctuelles } = this.charges[nom], eps = 1e-9 * L;
      const x = Array.from({ length: n }, (_, i) => L * i / (n - 1));
      for (const [a] of ponctuelles) x.push(Math.max(a - eps, 0), Math.min(a + eps, L));
      x.sort((a, b) => a - b);
      const V = x.map(t => this.efforts(nom, t)[1]), zerosV = [];
      for (let i = 0; i + 1 < x.length; i++)
        if (V[i] * V[i + 1] < 0) zerosV.push(x[i] - V[i] * (x[i + 1] - x[i]) / (V[i + 1] - V[i]));
      return [...x, ...zerosV].sort((a, b) => a - b);
    }

    /** Déplacements locaux [u, v] : intégration de EA u' = N et EI v'' = M. */
    deformee(nom, x) {
      const st = this.structure, b = st.barres[nom], f = this.forcesBarres[nom];
      const { L, px: [p1, p2], py: [q1, q2], ponctuelles } = this.charges[nom];
      const { c, s } = geometrie(st, nom), { EA, EI } = rigidites(st, nom);
      const d1 = this.deplacement(b.debut), d2 = this.deplacement(b.fin);
      const v1 = -s * d1[0] + c * d1[1], v2 = -s * d2[0] + c * d2[1];
      const primitiveN = t => ponctuelles.reduce((r, [a, Px]) => r - Px * Math.max(t - a, 0),
        -f[0] * t - p1 * t * t / 2 - (p2 - p1) * t ** 3 / (6 * L));
      const primitiveM = t => ponctuelles.reduce((r, [a, , Py]) => r + Py * Math.max(t - a, 0) ** 3 / 6,
        -f[2] * t * t / 2 + f[1] * t ** 3 / 6 + q1 * t ** 4 / 24 + (q2 - q1) * t ** 5 / (120 * L));
      const pente = (v2 - v1 - primitiveM(L) / EI) / L;
      return [c * d1[0] + s * d1[1] + primitiveN(x) / EA, v1 + pente * x + primitiveM(x) / EI];
    }

    /** [[Nmin, Nmax], [Vmin, Vmax], [Mmin, Mmax]] */
    extremes(nom) {
      const e = this.abscisses(nom, 401).map(x => this.efforts(nom, x));
      return [0, 1, 2].map(k => [Math.min(...e.map(v => v[k])), Math.max(...e.map(v => v[k]))]);
    }

    /** Déséquilibre global [somme FX, somme FY, somme M en O]. */
    residuEquilibre() {
      const st = this.structure, P = vecteurChargesNoeuds(st), R = [0, 0, 0];
      const force = (n, X, Y, M) => { R[0] += X; R[1] += Y; R[2] += M + n.x * Y - n.y * X; };
      Object.values(st.noeuds).forEach((n, i) =>
        force(n, ...[0, 1, 2].map(d => P[3 * i + d] + this.reactions[3 * i + d])));
      for (const [nom, ch] of Object.entries(this.charges)) {
        const f = reactionsBiAppuyee(ch), { c, s } = geometrie(st, nom), b = st.barres[nom];
        force(st.noeuds[b.debut], -c * f[0] + s * f[1], -s * f[0] - c * f[1], 0);
        force(st.noeuds[b.fin], -c * f[3] + s * f[4], -s * f[3] - c * f[4], 0);
      }
      return R;
    }

    /** Résultats de l'état 0 (i = 0) ou de l'état i de la méthode des forces. */
    etatIsostatique(i) {
      const forces = i ? this.details.etats[i - 1] : this.details.etat0;
      const charges = !i ? this.charges : Object.fromEntries(Object.entries(this.charges).map(
        ([nom, { L }]) => [nom, { L, px: [0, 0], py: [0, 0], ponctuelles: [] }]));
      return new Resultats(this.methode, this.structure, this.deplacements, this.reactions, forces, charges, {});
    }
  }

  // ------------------------------------------------------------ Comparaison
  /** Pour chaque grandeur : [libellé, valeur max, écart max, écart relatif]. */
  function ecarts(r1, r2) {
    const famille = (libelle, v1, v2) => {
      const sain = v => (Number.isNaN(v) ? 0 : v);
      const maxi = Math.max(0, ...[...v1, ...v2].map(v => Math.abs(sain(v))));
      const e = Math.max(0, ...v1.map((v, i) => Math.abs(sain(v) - sain(v2[i]))));
      return [libelle, maxi, e, maxi > 1e-12 ? e / maxi : 0];
    };
    const ddl = (v, k, f = 1) => v.filter((_, i) => k.includes(i % 3)).map(x => x * f);
    const bouts = (r, k) => Object.values(r.forcesBarres).flat().filter((_, i) => i % 3 === k);
    return [
      famille("Déplacements (mm)", ddl(r1.deplacements, [0, 1], 1e3), ddl(r2.deplacements, [0, 1], 1e3)),
      famille("Rotations (mrad)", ddl(r1.deplacements, [2], 1e3), ddl(r2.deplacements, [2], 1e3)),
      famille("Réactions, forces (kN)", ddl(r1.reactions, [0, 1]), ddl(r2.reactions, [0, 1])),
      famille("Réactions, moments (kN.m)", ddl(r1.reactions, [2]), ddl(r2.reactions, [2])),
      famille("Efforts N (kN)", bouts(r1, 0), bouts(r2, 0)),
      famille("Efforts V (kN)", bouts(r1, 1), bouts(r2, 1)),
      famille("Moments M (kN.m)", bouts(r1, 2), bouts(r2, 2)),
    ];
  }

  return { ErreurModele, APPUIS, LIAISONS, DIRECTIONS, geometrie, verifier,
           calculerMEF, calculerForces, ecarts };
})();

if (typeof module !== "undefined") module.exports = Calcul;
