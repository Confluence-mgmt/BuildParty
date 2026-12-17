export interface AssetLicenceGroup {
  license: string;
  files: string[];
}
export function assetLicences(assets: readonly { file?: unknown; license?: unknown }[] | undefined): AssetLicenceGroup[];
