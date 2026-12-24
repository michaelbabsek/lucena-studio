# Web fonts, all under the SIL Open Font License 1.1.
{ runCommand, fetchurl, woff2, inter, jetbrains-mono }:
let
  interTight = fetchurl {
    name = "InterTight-wght.ttf";
    url = "https://raw.githubusercontent.com/google/fonts/0b58fb370093f9a9f4ff785d94405710b79de67c/ofl/intertight/InterTight%5Bwght%5D.ttf";
    hash = "sha256-uBtz3LZN88IwyrreffbFdzv4YyM/JMnuUQh1GfH4i28=";
  };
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
