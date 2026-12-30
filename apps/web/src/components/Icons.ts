import type { Html } from "effect/ui/html"
import ArrowLeft from "vadivam/icons/arrow-left"
import Cloud from "vadivam/icons/cloud"
import Laptop from "vadivam/icons/laptop"
import Puzzle from "vadivam/icons/puzzle"
import Server from "vadivam/icons/server"
import Smartphone from "vadivam/icons/smartphone"
import Tags from "vadivam/icons/tags"
import Webhook from "vadivam/icons/webhook"
import Archive from "vadivam/icons/archive"
import ArchiveRestore from "vadivam/icons/archive-arrow-up"
import ArrowRight from "vadivam/icons/arrow-right"
import ArrowUpRight from "vadivam/icons/arrow-up-right"
import BookCheck from "vadivam/icons/book-check"
import BookOpen from "vadivam/icons/book-open"
import Bot from "vadivam/icons/bot"
import Check from "vadivam/icons/check"
import ChevronDown from "vadivam/icons/chevron-down"
import ChevronLeft from "vadivam/icons/chevron-left"
import ChevronRight from "vadivam/icons/chevron-right"
import CircleUser from "vadivam/icons/circle-user"
import Clock from "vadivam/icons/clock"
import Command from "vadivam/icons/command"
import Copy from "vadivam/icons/copy"
import CornerDownLeft from "vadivam/icons/corner-down-left"
import Database from "vadivam/icons/database"
import Download from "vadivam/icons/download"
import Ellipsis from "vadivam/icons/ellipsis"
import ExternalLink from "vadivam/icons/external-link"
import File from "vadivam/icons/file"
import FileText from "vadivam/icons/file-text"
import Hash from "vadivam/icons/hash"
import SlidersHorizontal from "vadivam/icons/sliders-horizontal"
import Folders from "vadivam/icons/folders"
import Folder from "vadivam/icons/folder"
import FolderPlus from "vadivam/icons/folder-plus"
import FolderSearch from "vadivam/icons/folder-search"
import HardDrive from "vadivam/icons/hard-drive"
import Image from "vadivam/icons/image"
import Inbox from "vadivam/icons/inbox"
import Info from "vadivam/icons/info"
import KeyRound from "vadivam/icons/key-round"
import Keyboard from "vadivam/icons/keyboard"
import LayoutGrid from "vadivam/icons/layout-grid"
import Link from "vadivam/icons/link"
import List from "vadivam/icons/list"
import ListClock from "vadivam/icons/list-clock"
import Loader from "vadivam/icons/loader"
import LogOut from "vadivam/icons/log-out"
import Menu from "vadivam/icons/menu"
import Monitor from "vadivam/icons/monitor"
import Moon from "vadivam/icons/moon"
import PanelLeft from "vadivam/icons/panel-left"
import PanelRight from "vadivam/icons/panel-right"
import Pencil from "vadivam/icons/pencil"
import Plug from "vadivam/icons/plug"
import Plus from "vadivam/icons/plus"
import RefreshCw from "vadivam/icons/refresh-cw"
import RotateCcw from "vadivam/icons/rotate-ccw"
import Search from "vadivam/icons/search"
import Settings from "vadivam/icons/settings"
import Sparkles from "vadivam/icons/sparkles"
import Square from "vadivam/icons/square"
import SquareCheck from "vadivam/icons/square-check"
import StickyNote from "vadivam/icons/sticky-note"
import Sun from "vadivam/icons/sun"
import Tag from "vadivam/icons/tag"
import Trash from "vadivam/icons/trash"
import Paperclip from "vadivam/icons/paperclip"
import Redo from "vadivam/icons/redo-2"
import Undo from "vadivam/icons/undo-2"
import Pin from "vadivam/icons/pin"
import PinOff from "vadivam/icons/pin-off"
import Upload from "vadivam/icons/upload"
import Users from "vadivam/icons/users"
import X from "vadivam/icons/x"
import Zap from "vadivam/icons/zap"
import Rss from "vadivam/icons/rss"
import Shuffle from "vadivam/icons/shuffle"
import Share from "vadivam/icons/share"
import Highlighter from "vadivam/icons/highlighter"
import Headphones from "vadivam/icons/headphones"
import MessageSquare from "vadivam/icons/message-square"
import Play from "vadivam/icons/play"

type IconNode = typeof Search

const icons = {
  webhook: Webhook,
  tags: Tags,
  smartphone: Smartphone,
  server: Server,
  puzzle: Puzzle,
  laptop: Laptop,
  cloud: Cloud,
  arrowLeft: ArrowLeft,
  archive: Archive,
  archiveRestore: ArchiveRestore,
  arrowRight: ArrowRight,
  arrowUpRight: ArrowUpRight,
  bookCheck: BookCheck,
  later: BookOpen,
  pin: Pin,
  zap: Zap,
  rss: Rss,
  shuffle: Shuffle,
  share: Share,
  highlighter: Highlighter,
  headphones: Headphones,
  comment: MessageSquare,
  play: Play,
  pinOff: PinOff,
  bot: Bot,
  check: Check,
  chevronDown: ChevronDown,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  user: CircleUser,
  clock: Clock,
  command: Command,
  copy: Copy,
  enter: CornerDownLeft,
  database: Database,
  download: Download,
  ellipsis: Ellipsis,
  externalLink: ExternalLink,
  file: File,
  fileText: FileText,
  folder: Folder,
  folders: Folders,
  sliders: SlidersHorizontal,
  hash: Hash,
  folderPlus: FolderPlus,
  folderSearch: FolderSearch,
  drive: HardDrive,
  image: Image,
  inbox: Inbox,
  info: Info,
  key: KeyRound,
  keyboard: Keyboard,
  grid: LayoutGrid,
  link: Link,
  list: List,
  activity: ListClock,
  loader: Loader,
  logOut: LogOut,
  menu: Menu,
  monitor: Monitor,
  moon: Moon,
  panel: PanelLeft,
  panelRight: PanelRight,
  pencil: Pencil,
  plug: Plug,
  plus: Plus,
  refresh: RefreshCw,
  restore: RotateCcw,
  search: Search,
  settings: Settings,
  sparkles: Sparkles,
  square: Square,
  squareCheck: SquareCheck,
  note: StickyNote,
  sun: Sun,
  tag: Tag,
  trash: Trash,
  paperclip: Paperclip,
  redo: Redo,
  undo: Undo,
  upload: Upload,
  users: Users,
  x: X
} satisfies Record<string, IconNode>

export type IconName = keyof typeof icons

export const iconNames = Object.keys(icons) as [IconName, ...Array<IconName>]

const nodes = <M>(h: Html.H<M>, list: IconNode): Array<unknown> =>
  list.map(([tag, attrs, children]) => {
    const values = Object.fromEntries(
      Object.entries(attrs).filter(([, v]) => v !== undefined && v !== false).map(([k, v]) => [k, String(v)])
    )
    const element = (h as unknown as Record<string, { attrs: (a: Record<string, string>) => { children: (...c: Array<unknown>) => unknown } }>)[tag]!.attrs(values)
    return children === undefined ? element : element.children(...nodes(h, children))
  })

export const icon = <M>(h: Html.H<M>, name: IconName, className = "icon") =>
  h.svg.class(className).attrs({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true"
  }).children(...(nodes(h, icons[name]) as Array<never>))
