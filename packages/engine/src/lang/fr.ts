import type { LanguagePack } from "./types.ts";

export const fr: LanguagePack = {
  code: "fr",
  name: "French",
  label: "Français",
  openers: [
    "que", "qu'est-ce", "quoi", "pourquoi", "comment", "quand", "ou", "quel", "quelle", "quels", "quelles", "qui",
    "pouvez-vous", "pourriez-vous", "peux-tu", "avez-vous", "as-tu", "est-ce que", "parlez-moi", "parle-moi",
    "racontez-moi", "expliquez", "explique", "decrivez", "decris", "concevez", "implementez", "ecrivez", "imaginez",
    "supposons", "dites-moi",
  ],
  preambles: ["alors", "donc", "et", "bon", "bien", "d'accord", "tres bien", "parfait"],
  stopwords: ["le", "la", "les", "de", "du", "des", "et", "ou", "en", "un", "une", "avec", "pour", "dans", "que"],
  suffixes: ["es", "s", "x"],
  cues: {
    code: [
      "ecri(vez|s) une? (fonction|methode|programme|requete)", "implemente\\w*", "algorithme", "complexite",
      "liste chainee", "arbre binaire", "etant donne une? (tableau|chaine|liste|matrice|arbre|graphe)",
    ],
    design: ["conce(vez|voir|vriez|ption)", "architecture", "passer a l'echelle", "scalab\\w+", "haut niveau", "diagramme", "modele de donnees", "microservices?"],
    behavioral: [
      "parle[zs]?-moi de (vous|toi|une fois|une situation)", "racontez-moi", "decri(vez|s) une (fois|situation)",
      "donnez-moi un exemple", "conflit", "desaccord", "echec", "erreur", "fier\\w*", "faiblesse", "point fort",
      "pourquoi (voulez-vous|cette entreprise|nous)",
    ],
  },
};
