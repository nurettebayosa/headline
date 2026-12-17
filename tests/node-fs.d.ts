// The one Node API the tests use (the guards read CSS from disk), typed here instead of pulling in @types/node.
declare module "node:fs" {
  export function readFileSync(path: URL, encoding: "utf8"): string;
}
