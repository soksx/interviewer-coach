import type { LanguagePack } from "./types.ts";

export const es: LanguagePack = {
  code: "es",
  name: "Spanish",
  label: "Español",
  openers: [
    "que", "por que", "como", "cuando", "donde", "cual", "cuales", "quien", "puedes", "podrias", "has", "tienes",
    "cuentame", "hablame", "explica", "explicame", "describe", "describeme", "disena", "implementa", "escribe",
    "imagina", "supon", "supongamos", "dime", "dame",
  ],
  preambles: ["bueno", "vale", "entonces", "y", "pues", "bien", "perfecto", "genial"],
  stopwords: ["el", "la", "los", "las", "de", "del", "y", "o", "en", "un", "una", "con", "para", "por", "que"],
  suffixes: ["es", "s"],
  cues: {
    code: [
      "escribe una? (funcion|metodo|programa|consulta)", "implementa\\w*", "algoritmo", "complejidad", "lista enlazada",
      "arbol binario", "dad[oa] una? (array|arreglo|cadena|lista|matriz|arbol|grafo)",
    ],
    design: ["disen\\w+", "arquitectura", "escal\\w+", "alto nivel", "diagrama", "como construirias", "modelo de datos", "microservicios?"],
    behavioral: [
      "(cuentame|hablame) (de|sobre) (ti|una vez|una situacion)", "describe una (vez|situacion)", "dame un ejemplo",
      "conflicto", "desacuerdo", "error", "fracaso", "orgullos\\w+", "debilidad", "fortaleza",
      "por que quieres", "por que (esta|nuestra) empresa",
    ],
  },
};
