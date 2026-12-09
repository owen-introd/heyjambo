# Architecture diagrams

Mermaid sources (`.mmd`) are the source of truth. Rendered `.svg` files are provided for the v2 set (29-34).

| Range | Set | Status |
|-------|-----|--------|
| 01-28 | v1 platform architecture | Designed |
| 29 | AWS target architecture | Designed; synthesised with CDK, nothing deployed |
| 30 | Permanent URL and DNS (Cloudflare DNS, AWS resolver) | Designed |
| 31 | Device lifecycle | Designed |
| 32 | Inventory and preorder flow | Designed |
| 33 | Order to ship, hub and spoke | Designed |
| 34 | Systems of record | Designed |

Colour key in the v2 set: amber = designed, not deployed; grey = unknown; red = absent.

Render locally with `npx @mermaid-js/mermaid-cli -i <file>.mmd -o <file>.svg`.
