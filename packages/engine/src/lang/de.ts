import type { LanguagePack } from "./types.ts";

export const de: LanguagePack = {
  code: "de",
  name: "German",
  label: "Deutsch",
  openers: [
    "was", "warum", "wieso", "wie", "wann", "wo", "welche", "welcher", "welches", "wer", "konnen sie", "konnten sie",
    "kannst du", "haben sie", "hast du", "erzahlen sie", "erzahl", "erklaren sie", "erklar", "beschreiben sie",
    "beschreib", "entwerfen sie", "implementieren sie", "schreiben sie", "stellen sie sich vor", "angenommen",
    "nennen sie", "gibt es",
  ],
  preambles: ["also", "und", "gut", "okay", "ok", "nun", "prima", "alles klar", "sehr gut"],
  stopwords: ["der", "die", "das", "den", "dem", "des", "und", "oder", "in", "ein", "eine", "einen", "mit", "fur", "von", "zu"],
  suffixes: ["en", "er", "es", "e", "n", "s"],
  cues: {
    code: [
      "schreiben sie eine? (funktion|methode|programm|abfrage)", "implementier\\w+", "algorithmus", "zeitkomplexitat",
      "verkettete liste", "binarbaum", "gegeben (ist|sei) eine? (array|string|liste|matrix|baum|graph)",
    ],
    design: ["entwerfen", "entwurf", "architektur", "skalier\\w+", "system fur", "diagramm", "datenmodell", "microservices?"],
    behavioral: [
      "erzahlen sie (mir )?(von|uber) (sich|einer situation|einem mal)", "beschreiben sie eine situation",
      "nennen sie (mir )?ein beispiel", "konflikt", "meinungsverschiedenheit", "gescheitert", "fehler", "stolz",
      "schwache", "starke", "warum (mochten sie|wollen sie|dieses unternehmen|wir)",
    ],
  },
};
