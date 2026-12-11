/**
 * A link to one Blueprint node in a reply (#24): ue-node:<asset path>#<node>,
 * where the node is its GUID (or a name the Blueprint has once). The chat
 * draws it as a link that opens the Blueprint editor on the node.
 */
export const NODE_LINK_SCHEME = "ue-node:";

export const nodeLinkHref = (assetPath: string, nodeId: string): string => `${NODE_LINK_SCHEME}${assetPath}#${nodeId}`;

/** The asset path and node a ue-node: link names, or null when it is not one. */
export function parseNodeLink(url: string | null | undefined): { path: string; node: string } | null {
  const u = (url ?? "").trim();
  if (!u.toLowerCase().startsWith(NODE_LINK_SCHEME)) return null;
  const rest = u.slice(NODE_LINK_SCHEME.length);
  const hash = rest.lastIndexOf("#");
  if (hash <= 0) return null;
  let path: string;
  let node: string;
  try {
    path = decodeURIComponent(rest.slice(0, hash));
    node = decodeURIComponent(rest.slice(hash + 1));
  } catch {
    return null;
  }
  if (!/^\/[A-Za-z0-9_]+\/[^\s#]+$/.test(path) || !/^[A-Za-z0-9_.\- ]{1,200}$/.test(node)) return null;
  return { path, node };
}
