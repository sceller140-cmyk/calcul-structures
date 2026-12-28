/* Dessin SVG : structure, charges, diagrammes et déformée.
   Dessin.tracer renvoie un repère qui sert ensuite à retrouver ce qu'on touche. */
"use strict";

const Dessin = (() => {
  const MARGE = 64;               // pixels réservés autour de la structure
  const echapper = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const nombre = (v, dec = 3) => {
    if (!Number.isFinite(v)) return "-";
    const t = v.toFixed(dec);
    return Number(t) === 0 ? t.replace("-", "") : t;
  };

  function repere(s, W, H) {
    const X = Object.values(s.noeuds).map(n => n.x), Y = Object.values(s.noeuds).map(n => n.y);
    const x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y);
    let k = Math.min((W - 2 * MARGE) / (x1 - x0 || 1e-9), (H - 2 * MARGE) / (y1 - y0 || 1e-9));
    if (k > 1e6) k = 40;          // un seul noeud
    const point = (x, y) => [W / 2 + (x - (x0 + x1) / 2) * k, H / 2 - (y - (y0 + y1) / 2) * k];
    /** Point d'une barre à l'abscisse x (m), décalé de v pixels suivant y local. */
    const surBarre = (nom, x, v = 0, u = 0) => {
      const g = Calcul.geometrie(s, nom), n = s.noeuds[s.barres[nom].debut];
      const [px, py] = point(n.x + g.c * x, n.y + g.s * x);
      return [px + u * g.c - v * g.s, py - u * g.s - v * g.c];
    };
    return { k, point, surBarre };
  }

  const chemin = pts => "M" + pts.map(p => p.map(v => v.toFixed(1)).join(" ")).join("L");
  const ligne = (pts, couleur, w = 2, extra = "") =>
    `<path d="${chemin(pts)}" fill="none" stroke="var(--${couleur})" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round" ${extra}/>`;

  function grille(W, H) {
    let t = "";
    for (let x = W / 2 % 24; x < W; x += 24) t += `M${x} 0V${H}`;
    for (let y = H / 2 % 24; y < H; y += 24) t += `M0 ${y}H${W}`;
    return `<path d="${t}" stroke="var(--grille)" fill="none"/>`;
  }

  /** Flèche dont la pointe est en p ; d : vecteur de la flèche en pixels. */
  function fleche([x, y], [dx, dy], pointe = true) {
    const L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L, t = Math.min(8, L * .6);
    const tete = pointe ? `<path d="M${x} ${y}L${x - t * ux - t * .45 * uy} ${y - t * uy + t * .45 * ux}L${x - t * ux + t * .45 * uy} ${y - t * uy - t * .45 * ux}Z" fill="var(--charge)"/>` : "";
    return ligne([[x - dx, y - dy], [x - ux * t * .8, y - uy * t * .8]], "charge", 1.5) + tete;
  }

  function appuis(s, r) {
    let t = "";
    const trait = 'stroke="var(--appui)" stroke-width="1.8"';
    for (const n of Object.values(s.noeuds)) {
      const [ux, uy, rz] = Calcul.APPUIS[n.appui] ?? [], [x, y] = r.point(n.x, n.y);
      if (!ux && !uy && !rz) continue;
      const tourne = ux && !uy ? "rotate(90)" : "";  // ux bloqué seul : appui latéral
      let forme;
      if (rz && ux && uy) forme = `<rect x="-11" y="-11" width="22" height="22" fill="var(--trait)" ${trait}/>`;
      else if (rz) forme = `<rect x="-9" y="-9" width="18" height="18" fill="var(--fond)" ${trait}/><path d="M-16 14H16" ${trait}/>`;
      else if (ux && uy) forme = `<path d="M0 0L-11 18H11Z" fill="var(--trait)" ${trait}/>`;
      else forme = `<path d="M0 0L-11 17H11Z" fill="var(--fond)" ${trait}/><path d="M-15 22H15" ${trait}/>`;
      t += `<g transform="translate(${x} ${y}) ${tourne}">${forme}</g>`;
    }
    return t;
  }

  function barres(s, r, couleur = "encre", w = 3) {
    let t = "", rotules = "";
    for (const nom of Object.keys(s.barres)) {
      const { L } = Calcul.geometrie(s, nom);
      t += ligne([r.surBarre(nom, 0), r.surBarre(nom, L)], couleur, w);
      (Calcul.LIAISONS[s.barres[nom].liaison] ?? []).forEach((libre, i) => {
        if (!libre) return;
        const [x, y] = r.surBarre(nom, i ? L : 0, 0, i ? -11 : 11);
        rotules += `<circle cx="${x}" cy="${y}" r="4.5" fill="var(--fond)" stroke="var(--${couleur})" stroke-width="1.8"/>`;
      });
    }
    return t + rotules;
  }

  /** Direction d'une charge à l'écran (y vers le bas). */
  function direction(s, barre, d) {
    const g = Calcul.geometrie(s, barre);
    return { "X global": [1, 0], "Y global": [0, -1], "x local": [g.c, -g.s], "y local": [-g.s, -g.c] }[d];
  }

  function charges(s, r, textes) {
    let t = "";
    const qmax = Math.max(1e-9, ...s.charges_reparties.flatMap(q => [Math.abs(q.q1), Math.abs(q.q2)]));
    for (const q of s.charges_reparties) {
      const { L } = Calcul.geometrie(s, q.barre), [ex, ey] = direction(s, q.barre, q.direction);
      const n = Math.max(3, Math.round(L * r.k / 24)), haut = [];
      for (let i = 0; i <= n; i++) {
        const x = L * i / n, v = (q.q1 + (q.q2 - q.q1) * i / n) / qmax * 26, p = r.surBarre(q.barre, x);
        haut.push([p[0] - v * ex, p[1] - v * ey]);
        if (Math.abs(v) > 4) t += fleche(p, [v * ex, v * ey]);
      }
      t += ligne(haut, "charge", 1.5);
      const [x, y] = haut[Math.round(n * .75)], signe = Math.sign(q.q1 + q.q2) || 1;
      const valeur = q.q1 === q.q2 ? nombre(Math.abs(q.q1), 1) : `${nombre(q.q1, 1)} à ${nombre(q.q2, 1)}`;
      textes.push([x - 9 * signe * ex, y - 9 * signe * ey, `${valeur} kN/m`, "charge"]);
    }
    const force = (p, f, [ex, ey], longueur) => {
      const d = longueur * Math.sign(f);
      t += fleche(p, [d * ex, d * ey]);
      textes.push([p[0] - (d + 9 * Math.sign(d)) * ex, p[1] - (d + 9 * Math.sign(d)) * ey, `${nombre(Math.abs(f), 1)} kN`, "charge"]);
    };
    for (const p of s.charges_ponctuelles)
      if (p.p) force(r.surBarre(p.barre, p.a), p.p, direction(s, p.barre, p.direction), 46);
    for (const c of s.charges_noeuds) {
      const n = s.noeuds[c.noeud], p = r.point(n.x, n.y);
      if (c.fx) force(p, c.fx, [1, 0], 36);
      if (c.fy) force(p, c.fy, [0, -1], 40);
      if (c.m) {                  // arc fléché, sens trigonométrique si m > 0
        const m = c.m > 0 ? 1 : -1, R = 17;
        t += `<path d="M${p[0] + m * R} ${p[1] + 6}A${R} ${R} 0 1 ${m > 0 ? 0 : 1} ${p[0] - m * R * .8} ${p[1] + 10}" fill="none" stroke="var(--charge)" stroke-width="1.8"/>`;
        t += fleche([p[0] - m * R * .55, p[1] + 15], [m * 5, 6]);
        textes.push([p[0], p[1] + 30, `${nombre(Math.abs(c.m), 1)} kN.m`, "charge"]);
      }
    }
    return t;
  }

  /** Place les textes en les écartant les uns des autres. */
  function placer(textes, W, H) {
    const places = [];
    return textes.map(([x, y, texte, classe]) => {
      const l = texte.length * 7.2 + 4, h = 15;
      const borne = (v, a, b) => Math.min(Math.max(v, a), b);
      let choix;
      for (const [dx, dy] of [[0, 0], [0, -15], [0, 15], [l * .7, 0], [-l * .7, 0], [l * .6, -15], [-l * .6, -15], [l * .6, 15], [-l * .6, 15], [0, -30], [0, 30]]) {
        const c = [borne(x + dx, l / 2 + 2, W - l / 2 - 2), borne(y + dy, h / 2 + 2, H - h / 2 - 2)];
        if (!choix) choix = c;
        if (places.every(p => Math.abs(p.x - c[0]) > (p.l + l) / 2 || Math.abs(p.y - c[1]) > h)) { choix = c; break; }
      }
      places.push({ x: choix[0], y: choix[1], l });
      return `<text x="${choix[0].toFixed(1)}" y="${(choix[1] + 4.5).toFixed(1)}" text-anchor="middle" class="${classe}">${echapper(texte)}</text>`;
    }).join("");
  }

  function modele(s, r, textes) {
    const milieu = Object.values(s.noeuds).reduce((m, n, _, t) => [m[0] + n.x / t.length, m[1] + n.y / t.length], [0, 0]);
    const centre = r.point(...milieu);
    let t = appuis(s, r) + charges(s, r, textes) + barres(s, r);
    for (const [nom, n] of Object.entries(s.noeuds)) {
      const [x, y] = r.point(n.x, n.y);
      t += `<circle cx="${x}" cy="${y}" r="4" fill="var(--encre)"/>`;
      textes.unshift([x + (x > centre[0] ? 14 : -14), y + 13, nom, "noeud"]);
    }
    for (const nom of Object.keys(s.barres))
      textes.push([...r.surBarre(nom, Calcul.geometrie(s, nom).L / 2, -13), nom, "barre"]);
    return t;
  }

  /** Diagramme N, V ou M ; M est tracé du côté de la fibre tendue. */
  function diagramme(res, vue, r, textes) {
    const s = res.structure, rang = "NVM".indexOf(vue);
    const courbes = Object.keys(s.barres).map(nom => {
      const x = res.abscisses(nom);
      return { nom, x, v: x.map(t => res.efforts(nom, t)[rang]) };
    });
    const maxi = Math.max(...courbes.flatMap(c => c.v.map(Math.abs)));
    const ech = maxi > 1e-9 ? (vue === "M" ? -1 : 1) * 46 / maxi : 0;
    let t = "";
    for (const { nom, x, v } of courbes) {
      const L = x[x.length - 1], pts = x.map((a, i) => r.surBarre(nom, a, ech * v[i]));
      const contour = [r.surBarre(nom, 0), ...pts, r.surBarre(nom, L)];
      t += `<path d="${chemin(contour)}Z" fill="var(--${vue})" fill-opacity=".16"/>` + ligne(contour, vue, 1.6);
      const ecrites = [];
      const haut = v.indexOf(Math.max(...v)), bas = v.indexOf(Math.min(...v));
      // Effort constant : une seule valeur, au milieu de la barre
      const reperes = v[haut] - v[bas] < .01 * maxi ? [v.length >> 1] : [haut, bas, 0, v.length - 1];
      for (const i of reperes) {
        if (Math.abs(v[i]) < .005 * maxi || ecrites.some(e => Math.abs(e - v[i]) < .01 * maxi)) continue;
        ecrites.push(v[i]);
        textes.push([...r.surBarre(nom, x[i], ech * v[i] + 9 * Math.sign(ech * v[i])), nombre(v[i], 2), vue]);
      }
    }
    return t + appuis(s, r) + barres(s, r);
  }

  function deformee(res, r) {
    const s = res.structure;
    const courbes = Object.keys(s.barres).map(nom => ({ nom, pts: res.abscisses(nom).map(x => [x, ...res.deformee(nom, x)]) }));
    const maxi = Math.max(...courbes.flatMap(c => c.pts.map(p => Math.hypot(p[1], p[2]))));
    const ampli = maxi > 1e-12 ? 36 / (maxi * r.k) : 0;
    const t = barres(s, r, "trait", 2) + appuis(s, r) + courbes.map(({ nom, pts }) =>
      ligne(pts.map(([x, u, v]) => r.surBarre(nom, x, v * ampli * r.k, u * ampli * r.k)), "charge", 2.6)).join("");
    return [t, ampli, maxi];
  }

  /** Dessine et renvoie { repere, ampli, maxi }. */
  function tracer(svg, s, vue, res) {
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H) return null;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    if (!Object.keys(s.noeuds).length) {
      svg.innerHTML = grille(W, H) + placer([[W / 2, H / 2, "Ajoutez un premier noeud", "barre"]], W, H);
      return null;
    }
    const r = repere(s, W, H), textes = [];
    let corps, ampli, maxi;
    if (vue === "Modèle") corps = modele(s, r, textes);
    else if (vue === "Déformée") [corps, ampli, maxi] = deformee(res, r);
    else corps = diagramme(res, vue, r, textes);
    svg.innerHTML = grille(W, H) + corps + `<g id="curseur"></g>` + placer(textes, W, H);
    return { repere: r, ampli, maxi };
  }

  /** Barre la plus proche du point touché : { nom, x, distance }. */
  function barreTouchee(s, r, px, py) {
    let mieux = null;
    for (const nom of Object.keys(s.barres)) {
      const { L } = Calcul.geometrie(s, nom), a = r.surBarre(nom, 0), b = r.surBarre(nom, L);
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.min(1, Math.max(0, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy)));
      const distance = Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
      if (!mieux || distance < mieux.distance) mieux = { nom, x: t * L, distance };
    }
    return mieux;
  }

  return { tracer, barreTouchee, echapper, nombre };
})();
