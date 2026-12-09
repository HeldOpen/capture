{ pkgs, ... }:
{
  # pnpm switches itself to the version pinned in package.json's packageManager.
  languages.javascript = {
    enable = true;
    package = pkgs.nodejs_22;
    pnpm.enable = true;
  };
}
