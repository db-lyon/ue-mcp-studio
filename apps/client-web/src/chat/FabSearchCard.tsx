import { fabFilters, type FabSearch } from "@ue-mcp-studio/client-core";
import { openExternal } from "../native";

/**
 * Search on Fab (#25): the query and filters the agent suggested, and a
 * button that opens fab.com's own search page in the system browser. Fab
 * offers no search interface for clients and its terms forbid reading
 * listings, so the card shows no listing, price or picture, and nothing in it
 * can buy or download.
 */
export function FabSearchCard({ search }: { search: FabSearch }) {
  const filters = fabFilters(search);
  return (
    <div className="fab-card" role="group" aria-label="Search on Fab">
      <div className="fab-card-row">
        <strong className="fab-card-title">Search on Fab</strong>
        <span className="fab-card-query" title={search.query}>{search.query ? `"${search.query}"` : "every listing"}</span>
        <span className="spacer" />
        <button className="primary" title={search.url} onClick={() => openExternal(search.url)}>Open on fab.com</button>
      </div>
      {filters.length > 0 && (
        <div className="fab-card-filters" aria-label="Filters">
          {filters.map((f) => <span key={f} className="fab-chip">{f}</span>)}
        </div>
      )}
      <div className="dim small">Opens Fab's own search page in your browser. Studio shows no listings from Fab.</div>
    </div>
  );
}
