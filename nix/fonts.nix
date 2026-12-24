# Web fonts, all under the SIL Open Font License 1.1.
{ lib, runCommand, fetchurl, woff2, inter, jetbrains-mono }:
let
  sources = lib.importJSON ../data/sources.json;
  interTight = fetchurl (removeAttrs (lib.findFirst (f: f.installAs == "InterTight.woff2") null sources.fonts) [ "installAs" ]);
in
runCommand "lucena-fonts" { nativeBuildInputs = [ woff2 ]; } ''
  mkdir -p work $out
  cp ${interTight} work/InterTight.ttf
  cp ${inter}/share/fonts/truetype/InterVariable.ttf work/Inter.ttf
  cp ${jetbrains-mono}/share/fonts/truetype/JetBrainsMono-Bold.ttf work/JetBrainsMono-Bold.ttf
  chmod u+w work/*
  for f in work/*.ttf; do woff2_compress "$f"; done
  cp work/*.woff2 $out/
''
