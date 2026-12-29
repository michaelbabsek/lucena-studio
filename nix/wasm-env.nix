# How C and Rust are compiled and linked for WebAssembly. The wrapped compiler of Nix is for one system only, so it stays
# the compiler for native programs and this one is for the page.
{ lib, llvmPackages, lld }:
let
  clang = llvmPackages.clang-unwrapped;
in
{
  CC_wasm32_unknown_unknown = lib.getExe' clang "clang";
  CFLAGS_wasm32_unknown_unknown = "-isystem ${lib.getLib clang}/lib/clang/${lib.versions.major clang.version}/include";
  AR_wasm32_unknown_unknown = lib.getExe' llvmPackages.llvm "llvm-ar";
  CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_LINKER = lib.getExe' lld "wasm-ld";
}
