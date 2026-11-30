import type { LanguagePack } from "./types.ts";

export const pt: LanguagePack = {
  code: "pt",
  name: "Portuguese",
  label: "Português",
  openers: [
    "que", "o que", "por que", "porque", "como", "quando", "onde", "qual", "quais", "quem", "pode", "poderia",
    "voce pode", "voce ja", "voce tem", "conte-me", "conta-me", "me conte", "fale", "fale-me", "explique",
    "descreva", "projete", "desenhe", "implemente", "escreva", "imagine", "suponha", "diga-me", "me diga",
  ],
  preambles: ["bom", "entao", "e", "certo", "ok", "otimo", "perfeito", "muito bem"],
  stopwords: ["o", "a", "os", "as", "de", "do", "da", "dos", "das", "e", "ou", "em", "um", "uma", "com", "para", "por", "que"],
  suffixes: ["es", "s"],
  cues: {
    code: [
      "escreva uma? (funcao|metodo|programa|consulta)", "implement\\w+", "algoritmo", "complexidade", "lista ligada",
      "lista encadeada", "arvore binaria", "dad[oa] uma? (array|vetor|string|lista|matriz|arvore|grafo)",
    ],
    design: ["projet\\w+", "desenh\\w+", "arquitetura", "escal\\w+", "alto nivel", "diagrama", "modelo de dados", "microsservicos?", "microservicos?"],
    behavioral: [
      "(conte-me|conta-me|me conte|fale-me|fale) (de|sobre) (voce|uma vez|uma situacao)", "descreva uma (vez|situacao)",
      "de-me um exemplo", "me de um exemplo", "conflito", "desacordo", "fracasso", "erro", "orgulh\\w+", "fraqueza",
      "ponto forte", "por que (voce quer|esta empresa|nos)",
    ],
  },
};
