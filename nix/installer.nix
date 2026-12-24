# lucena-install SRC.app DEST_DIR: used by module.nix on every activation. After the installer of c.fit
# (THIRD_PARTY.md).
#
# It installs a real copy: an app that runs from the Nix store collects permissions per store path and is not found
# by Spotlight. A copy with the same code hash and an intact signature is left alone; everything else is replaced
# by a copy that was verified first.
{ writeShellApplication }:
writeShellApplication {
  name = "lucena-install";
  text = ''
    die() {
      printf 'lucena-install: error: %s\n' "$*" >&2
      exit 1
    }
    [ "$#" -eq 2 ] || die "usage: lucena-install SRC.app DEST_DIR"
    src="''${1%/}"
    folder="''${2%/}"
    [ -d "$src" ] || die "source missing: $src"
    if [ ! -d "$folder" ] || [ -L "$folder" ]; then
      die "no such folder: $folder"
    fi
    name="''${src##*/}"
    dest="$folder/$name"

    code_hash() {
      /usr/bin/codesign -dvvv "$1" 2>&1 | /usr/bin/sed -n 's/^CDHash=//p' || true
    }
    want="$(code_hash "$src")"
    [ -n "$want" ] || die "cannot read the signature of $src"
    verified() {
      [ -d "$1" ] && [ ! -L "$1" ] && /usr/bin/codesign --verify --deep --strict "$1" >/dev/null 2>&1 \
        && [ "$(code_hash "$1")" = "$want" ]
    }

    if verified "$dest"; then
      exit 0
    fi
    echo "lucena-install: installing $dest"
    work="$(/usr/bin/mktemp -d "$folder/.lucena-install.XXXXXX")" || die "cannot write to $folder"
    staged="$work/$name"
    /usr/bin/ditto "$src" "$staged" || die "copy failed (left at $work)"
    /bin/chmod -R u+w,go-w "$staged" || die "chmod failed (left at $work)"
    if [ "$EUID" -eq 0 ]; then
      /usr/sbin/chown -R root:wheel "$staged" || die "chown failed (left at $work)"
    fi
    verified "$staged" || die "the copy does not verify (left at $work)"
    if [ -e "$dest" ] || [ -L "$dest" ]; then
      /bin/mv "$dest" "$work/previous.app" || die "cannot move the installed copy (left at $work)"
    fi
    if ! /bin/mv "$staged" "$dest"; then
      [ ! -e "$work/previous.app" ] || /bin/mv "$work/previous.app" "$dest" || die "the old copy is at $work/previous.app"
      die "cannot put the new copy in place (left at $work)"
    fi
    /bin/rm -rf "''${work:?}" || echo "lucena-install: warning: could not remove $work" >&2
  '';
}
