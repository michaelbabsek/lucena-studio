# Lc0 with its Metal backend on the Mac. nixpkgs builds it for the processor only; elsewhere that build is used as it is.
{ lib, stdenv, lc0 }:
if !stdenv.hostPlatform.isDarwin then lc0
else lc0.overrideAttrs (old: {
  mesonFlags = assert lib.elem "-Dmetal=disabled" old.mesonFlags;
    lib.remove "-Dmetal=disabled" old.mesonFlags ++ [ "-Dmetal=enabled" ];
  # The package has its own patchPhase, which leaves `patches` out.
  postPatch = old.postPatch + "patch -p1 < ${./lc0-metal.patch}\n";
})
