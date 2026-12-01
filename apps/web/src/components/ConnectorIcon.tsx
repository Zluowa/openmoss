// FILE: ConnectorIcon.tsx
// Purpose: The icon of a connector everywhere it appears (Settings, the connect dialog, the
//   composer menu, `@` chips, sent messages): the vendor mark in its brand color for catalog
//   connectors, the site favicon for custom servers, and the MCP mark otherwise.
// Layer: UI shared component/helper
// Exports: ConnectorIcon, createConnectorIconElement

import { renderToStaticMarkup } from "react-dom/server";

import {
  type BrandArtwork,
  KNOWN_BRAND_ARTWORK,
  normalizeBrandKey,
  readableBrandColor,
} from "~/lib/brandIcons";

const MCP_ARTWORK = KNOWN_BRAND_ARTWORK.modelcontextprotocol!;

function connectorBrand(name: string): BrandArtwork | undefined {
  return KNOWN_BRAND_ARTWORK[normalizeBrandKey(name)];
}

/** Whether `name` (a connector or MCP server name) maps to a known vendor mark. */
export function hasConnectorBrand(name: string): boolean {
  return connectorBrand(name) !== undefined;
}

function BrandGlyph(props: { artwork: BrandArtwork; className?: string | undefined }) {
  const Icon = props.artwork.icon;
  // Near-black marks (Notion, Vercel) follow the text color instead of vanishing.
  const color = readableBrandColor(props.artwork.color) ?? "var(--foreground)";
  return <Icon aria-hidden="true" className={props.className} style={{ color }} />;
}

export function ConnectorIcon(props: {
  name: string;
  /** The server URL, when known. */
  url?: string | null | undefined;
  className?: string | undefined;
}) {
  const brand = connectorBrand(props.name);
  if (brand) return <BrandGlyph artwork={brand} className={props.className} />;
  // A server without a known brand shows the MCP mark: no favicon is fetched for it.
  return <BrandGlyph artwork={MCP_ARTWORK} className={props.className} />;
}

/** Lexical composer chips build their DOM imperatively; same icon choice as above. */
export function createConnectorIconElement(name: string, className: string): HTMLElement {
  const host = document.createElement("span");
  host.className = className;
  host.ariaHidden = "true";
  const brand = connectorBrand(name);
  const renderBrand = (artwork: BrandArtwork) => {
    host.innerHTML = renderToStaticMarkup(<BrandGlyph artwork={artwork} className="size-full" />);
  };
  if (brand) {
    renderBrand(brand);
    return host;
  }
  renderBrand(MCP_ARTWORK);
  return host;
}
