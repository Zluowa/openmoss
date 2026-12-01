// FILE: nativeMenuIcons.ts
// Purpose: Tell an inline SVG menu icon from a Central icon name (the in-app context menu
//          draws both).
// Layer: web platform utility
// Exports: isInlineSvgMenuIcon

export function isInlineSvgMenuIcon(icon: string): boolean {
  return icon.startsWith("<svg");
}
