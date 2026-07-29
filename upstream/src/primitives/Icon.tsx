/**
 * v1.533 (UI refresh) — line-art icon library.
 *
 * Ports the icon dictionary from the design archive's shell.jsx. All
 * icons are 24×24 viewBox, 1.6 default stroke width, rounded joins.
 * Each icon is a React fragment of <path/circle/rect/> elements.
 *
 * Usage:
 *   <Icon name="bell" size={18} />
 *   <Icon name="check" className="text-accent" strokeWidth={2} />
 *
 * Naming is the design's catalogue — matches the source so we can pull
 * additional icons in without renaming. Adding a new icon = one line in
 * the PATHS map.
 */
import type { JSX } from 'react';

export type IconName =
  | 'activity' | 'tasks' | 'files' | 'library' | 'contacts' | 'chat'
  | 'plus' | 'chevronDown' | 'chevronRight' | 'chevronLeft' | 'chevronUp'
  | 'search' | 'filter' | 'sort' | 'trash' | 'edit' | 'more' | 'moreH'
  | 'star' | 'starFill' | 'bell' | 'settings' | 'folder' | 'folderOpen'
  | 'inbox' | 'today' | 'upcoming' | 'workspace'
  | 'sidebarLeft' | 'sidebarRight' | 'paperclip' | 'send' | 'smile' | 'sparkles'
  | 'download' | 'upload' | 'link' | 'image' | 'pdf' | 'check' | 'x'
  | 'play' | 'pause' | 'flash' | 'target' | 'trendUp' | 'eye'
  | 'grid' | 'list' | 'archive' | 'help' | 'user' | 'users' | 'bot'
  | 'handoff' | 'crown' | 'book' | 'doc' | 'docFill' | 'crosshair'
  | 'work' | 'drive' | 'youtube' | 'sheet' | 'copy' | 'refresh' | 'cloud'
  | 'sun' | 'moon' | 'maximize' | 'flow';

const PATHS: Record<IconName, JSX.Element> = {
  cloud:        <><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"/></>,
  activity:     <><path d="M3 12h3l2-7 4 14 2-7h3"/></>,
  // Flowchart / process-graph: two connected nodes with an elbow edge (matches the BP flowchart canvas).
  flow:         <><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/><path d="M6.5 10v4a2 2 0 0 0 2 2H14"/></>,
  tasks:        <><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12l3 3 5-6"/></>,
  files:        <><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z"/></>,
  library:      <><path d="M4 5a1 1 0 0 1 1-1h4a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H5a1 1 0 0 1-1-1V5z"/><path d="M20 5a1 1 0 0 0-1-1h-4a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h5a1 1 0 0 0 1-1V5z"/></>,
  contacts:     <><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3 2.7-5 6-5s6 2 6 5"/><circle cx="17" cy="9" r="2.5"/><path d="M15 20c0-2.2 1.7-4 4-4"/></>,
  chat:         <><path d="M21 15a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v9z"/></>,
  plus:         <><path d="M12 5v14M5 12h14"/></>,
  chevronDown:  <><path d="M6 9l6 6 6-6"/></>,
  chevronRight: <><path d="M9 6l6 6-6 6"/></>,
  chevronLeft:  <><path d="M15 18l-6-6 6-6"/></>,
  chevronUp:    <><path d="M18 15l-6-6-6 6"/></>,
  search:       <><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></>,
  filter:       <><path d="M3 5h18M6 12h12M10 19h4"/></>,
  sort:         <><path d="M7 4v16m-3-3l3 3 3-3M17 20V4m-3 3l3-3 3 3"/></>,
  trash:        <><path d="M4 7h16M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2m-7 0v13a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V7"/></>,
  edit:         <><path d="M4 20h4l11-11-4-4L4 16v4z"/></>,
  more:         <><circle cx="12" cy="5" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="19" r="1.4" fill="currentColor"/></>,
  moreH:        <><circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/></>,
  star:         <><path d="M12 3l2.6 5.4L20 9.2l-4 3.9 1 5.5L12 16l-5 2.6 1-5.5-4-3.9 5.4-.8L12 3z"/></>,
  starFill:     <><path d="M12 3l2.6 5.4L20 9.2l-4 3.9 1 5.5L12 16l-5 2.6 1-5.5-4-3.9 5.4-.8L12 3z" fill="currentColor"/></>,
  bell:         <><path d="M6 8a6 6 0 1 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9z"/><path d="M10 21a2 2 0 0 0 4 0"/></>,
  settings:     <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></>,
  folder:       <><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z"/></>,
  folderOpen:   <><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v0H3z"/><path d="M3 9h18l-2 9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9z"/></>,
  inbox:        <><path d="M22 13h-6l-2 3h-4l-2-3H2"/><path d="M5 5l-2 8v6a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6l-2-8H5z"/></>,
  today:        <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 9h18M8 3v4M16 3v4"/></>,
  upcoming:     <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  workspace:    <><path d="M3 9l9-6 9 6v11a1 1 0 0 1-1 1h-5v-7H10v7H4a1 1 0 0 1-1-1V9z"/></>,
  sidebarLeft:  <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></>,
  sidebarRight: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></>,
  paperclip:    <><path d="M21 11l-9.5 9.5a5 5 0 0 1-7-7l9.5-9.5a3.5 3.5 0 0 1 5 5L9.5 18.5a2 2 0 0 1-3-3L15 7"/></>,
  send:         <><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/></>,
  smile:        <><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/></>,
  sparkles:     <><path d="M12 3l1.6 4 4 1.6-4 1.6L12 14l-1.6-3.8-4-1.6 4-1.6L12 3zM19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14z"/></>,
  download:     <><path d="M12 3v14M5 12l7 7 7-7M5 21h14"/></>,
  upload:       <><path d="M12 21V7M5 12l7-7 7 7M5 3h14"/></>,
  link:         <><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 1 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 1 0 7 7l1-1"/></>,
  image:        <><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></>,
  pdf:          <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></>,
  check:        <><path d="M5 12l5 5 9-9"/></>,
  x:            <><path d="M6 6l12 12M18 6L6 18"/></>,
  play:         <><path d="M8 5v14l11-7z"/></>,
  pause:        <><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></>,
  flash:        <><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></>,
  target:       <><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></>,
  trendUp:      <><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></>,
  eye:          <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></>,
  grid:         <><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></>,
  list:         <><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></>,
  archive:      <><rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4"/></>,
  help:         <><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 17h.01"/></>,
  user:         <><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/></>,
  users:        <><circle cx="9" cy="8" r="3.5"/><path d="M2 21c0-3.5 3-6 7-6s7 2.5 7 6"/><circle cx="17" cy="9" r="3"/><path d="M15 21c0-3 2.5-5 6-5"/></>,
  bot:          <><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 4v4M8 14h.01M16 14h.01M9 18h6"/></>,
  handoff:      <><path d="M7 8h13l-3-3M17 16H4l3 3"/></>,
  crown:        <><path d="M3 6l4 5 5-7 5 7 4-5-2 13H5L3 6z"/></>,
  sun:          <><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></>,
  moon:         <><path d="M21 12.8A8 8 0 1 1 11.2 3a6 6 0 0 0 9.8 9.8z"/></>,
  book:         <><path d="M4 4h12a4 4 0 0 1 4 4v13H8a4 4 0 0 1-4-4V4z"/><path d="M4 17h16"/></>,
  doc:          <><path d="M4 5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5z"/><path d="M14 3v5h5M8 13h8M8 17h5"/></>,
  docFill:     <><path d="M4 5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5z" fill="currentColor" fillOpacity="0.15"/><path d="M4 5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5z"/><path d="M14 3v5h5M8 13h8M8 17h5"/></>,
  crosshair:    <><circle cx="12" cy="12" r="5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></>,
  work:         <><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/></>,
  drive:        <><rect x="3" y="9" width="18" height="9" rx="2"/><circle cx="7" cy="13.5" r="1" fill="currentColor"/><path d="M11 13h7"/></>,
  youtube:      <><rect x="2.5" y="6" width="19" height="12" rx="3"/><path d="M10 9.5l5 2.5-5 2.5z" fill="currentColor"/></>,
  sheet:        <><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></>,
  copy:         <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/></>,
  maximize:     <><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></>,
  refresh:      <><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></>,
};

export interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
  strokeWidth?: number;
}

export function Icon({ name, size = 16, className = '', strokeWidth = 1.6 }: IconProps) {
  const p = PATHS[name];
  if (!p) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {p}
    </svg>
  );
}

