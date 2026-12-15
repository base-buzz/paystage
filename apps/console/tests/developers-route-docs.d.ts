declare module "*/check-route-docs.mjs" {
  export function derivePublicRoutes(root?: string): Array<{
    method: string;
    path: string;
    file: string;
  }>;
}
