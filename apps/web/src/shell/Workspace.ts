import { looksLikeUrl } from "@aruvi/api/urls"
import type { Item } from "@aruvi/api/domain/Item"
import { Effect, Layer, type Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Router, Subscription, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard, HtmlSubscription } from "effect/ui/html"
import { Toaster, ToasterRelay, ToastProvider, TooltipProvider } from "effect/ui/kit"
import { appBar } from "../components/AppBar.ts"
import { icon } from "../components/Icons.ts"
import { filingFolder } from "../components/Folders.ts"
import { AddPage } from "../pages/AddPage.ts"
import { ShufflePage } from "../pages/ShufflePage.ts"
import { ItemPage } from "../pages/ItemPage.ts"
import { LibraryPage, PaletteMode } from "../pages/LibraryPage.ts"
import { SharePage } from "../pages/SharePage.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog, undoToastPrefix } from "../services/ChangeLog.ts"
import { SaveLink, UndoChange, UndoLast, UpdateSettings, UploadFiles } from "../services/Commands.ts"
import { GetItem, GetSettings, ListFolders, RelatedItems } from "../services/Library.ts"
import { ItemPreview } from "../services/ItemPreview.ts"
import { SidebarOpen } from "../services/Layout.ts"
import { UPDATE_TOAST } from "../services/AppUpdate.ts"
import { LiveUpdates } from "../services/LiveUpdates.ts"
import { strings } from "../strings.ts"
import { CommandPalette } from "./CommandPalette.ts"
import { awaitPage, lazyFallback } from "./LazyPages.ts"
import { logo } from "../components/Logo.ts"
import { modKey } from "../components/Shortcuts.ts"
import { IconButton } from "../components/Tooltip.ts"
import { Sidebar } from "./Sidebar.ts"

// Most visits never open Settings.
const SettingsPage = Component.lazy("SettingsPage", () => import("../pages/SettingsPage.ts").then((m) => m.SettingsPage))

const isSettings = (route: AppRoute) => route._tag === "Settings" || route._tag === "SettingsPage"

const UserSchema = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: Schema.Literals(["admin", "member"])
})

const WorkspaceEvents = UiSchema.TaggedEnum({ RequestedSignOut: {} })

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable)

const BodyMessage = UiSchema.TaggedEnum({
  PressedPalette: {},
  PressedUndo: {},
  Pasted: { text: Schema.String },
  PastedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  ClosedPalette: {},
  ChangedPaletteMode: { mode: PaletteMode },
  SelectionChanged: { ids: Schema.Array(Schema.String) },
  RequestedPalette: { mode: PaletteMode },
  ClickedMenu: {},
  ClosedMenu: {},
  ToggledSidebar: {},
  PressedTheme: {},
  LoadedPage: { name: Schema.String },
  PressedGo: { to: Schema.Literals(["library", "pinned", "later", "archive", "trash", "settings", "keyboard", "add"]) },
  RequestedSignOut: {}
})
type BodyMessage = typeof BodyMessage.Type

const AppNavigation = Router.navigable(AppRoute)
const none = () => []
const preloadSettings = () => {
  void SettingsPage.preload()
  return []
}

const go = (to: typeof BodyMessage.cases.PressedGo.Type["to"]) => BodyMessage.PressedGo({ to })

/** The shortcuts that work on every page. `components/Shortcuts.ts` lists them for people. */
const shortcutsFor = (menuOpen: boolean): Array<HtmlKeyboard.Shortcut<BodyMessage> | HtmlKeyboard.Sequence<BodyMessage>> => [
  { key: "k", mod: true, message: BodyMessage.PressedPalette(), whileTyping: true, whileModal: true },
  { key: "z", mod: true, message: BodyMessage.PressedUndo() },
  { key: ",", mod: true, message: go("settings"), whileTyping: true },
  { key: "[", message: BodyMessage.ToggledSidebar() },
  { key: "T", shift: true, message: BodyMessage.PressedTheme() },
  { key: "?", message: go("keyboard") },
  { key: "n", message: go("add") },
  { keys: ["g", "e"], message: go("library") },
  { keys: ["g", "p"], message: go("pinned") },
  { keys: ["g", "l"], message: go("later") },
  { keys: ["g", "a"], message: go("archive") },
  { keys: ["g", "t"], message: go("trash") },
  { keys: ["g", "s"], message: go("settings") },
  ...(menuOpen ? [{ key: "Escape", message: BodyMessage.ClosedMenu() }] : [])
]

/** A link pasted anywhere outside a text field is saved. */
const pastedLinks = Subscription.make(
  "pasted-links",
  Stream.suspend(() => Stream.fromEventListener<ClipboardEvent>(document as unknown as Parameters<typeof Stream.fromEventListener>[0], "paste")).pipe(
    Stream.filter((event) => !isEditable(event.target)),
    Stream.map((event): BodyMessage | undefined => {
      const files = [...(event.clipboardData?.files ?? [])].filter((file) => /^image\/|^application\/pdf$/.test(file.type))
      if (files.length > 0) return BodyMessage.PastedFiles({ files })
      const text = event.clipboardData?.getData("text/plain")?.trim() ?? ""
      return looksLikeUrl(text) ? BodyMessage.Pasted({ text }) : undefined
    }),
    Stream.filter((message): message is BodyMessage => message !== undefined)
  )
)

const routeKey = (route: AppRoute) => AppRoute.printPath(route)

/** The signed-in layout: sidebar, the page for the route, and the command palette. */
const WorkspaceBody = Html.component({
  name: "WorkspaceBody",
  props: Schema.Struct({ route: AppRoute, user: UserSchema }),
  model: Schema.Struct({
    palette: Schema.Struct({ open: Schema.Boolean, mode: PaletteMode }),
    menuOpen: Schema.Boolean,
    loadedPages: Schema.Array(Schema.String),
    selection: Schema.Struct({ route: Schema.String, ids: Schema.Array(Schema.String) })
  }),
  message: BodyMessage,
  events: WorkspaceEvents,
  queries: { folders: { query: ListFolders, args: () => ({}) }, settings: { query: GetSettings, args: () => ({}) } },
  reads: { sidebarOpen: SidebarOpen, preview: ItemPreview }
}).make({
  init: () => ({ palette: { open: false, mode: "all" as const }, menuOpen: false, loadedPages: [], selection: { route: "", ids: [] } }),
  update: ($, message) => {
    // Pasting on a smart folder's page saves to no folder, since nothing can be filed in one.
    const folders = AsyncResult.isSuccess($.queries.folders) ? $.queries.folders.value : []
    const folderId = filingFolder($.props.route._tag === "Folder" ? $.props.route.params.id : null, folders)
    return BodyMessage.match(message, {
      PressedPalette: () => $.evolve({ palette: { open: !$.model.palette.open, mode: "all" } }),
      PressedUndo: () => $.run(UndoLast.make()),
      // The add page saves what's pasted on it itself, with its own folder and tags.
      Pasted: ({ text }) =>
        $.props.route._tag === "Add" ? $.model : $.run(SaveLink.make({ url: text.trim(), folderId }).pipe(Command.asNoop)),
      PastedFiles: ({ files }) =>
        $.props.route._tag === "Add" ? $.model : $.run(UploadFiles.make({ files, folderId }).pipe(Command.asNoop)),
      LoadedPage: ({ name }) => $.evolve({ loadedPages: (pages) => [...pages, name] }),
      ClosedPalette: () => $.evolve({ palette: { open: false, mode: "all" } }),
      ChangedPaletteMode: ({ mode }) => $.evolve({ palette: { open: true, mode } }),
      SelectionChanged: ({ ids }) => $.evolve({ selection: { route: routeKey($.props.route), ids } }),
      RequestedPalette: ({ mode }) => $.evolve({ palette: { open: true, mode } }),
      ClickedMenu: () => $.evolve({ menuOpen: (open) => !open }),
      ClosedMenu: () => $.evolve({ menuOpen: false }),
      ToggledSidebar: () => $.run(SidebarOpen.set(!$.reads.sidebarOpen)),
      // System, then light, then dark, and round again.
      PressedTheme: () => {
        const theme = AsyncResult.isSuccess($.queries.settings) ? $.queries.settings.value.theme : "system"
        const next = theme === "system" ? "light" : theme === "light" ? "dark" : "system"
        return $.run(UpdateSettings.make({ patch: { theme: next } }))
      },
      PressedGo: ({ to }) =>
        $.run((
          to === "library"
            ? AppNavigation.Library.push({ search: {} })
            : to === "pinned"
            ? AppNavigation.Pinned.push({ search: {} })
            : to === "later"
            ? AppNavigation.Later.push({ search: {} })
            : to === "archive"
            ? AppNavigation.Archive.push({ search: {} })
            : to === "trash"
            ? AppNavigation.Trash.push({ search: {} })
            : to === "add"
            ? AppNavigation.Add.push()
            : to === "keyboard"
            ? AppNavigation.SettingsPage.push({ params: { section: "keyboard" } })
            : AppNavigation.Settings.push()
        ).pipe(Command.asNoop)),
      RequestedSignOut: () => $.emit(WorkspaceEvents.RequestedSignOut())
    })
  },
  subscriptions: ({ model, props }) => [
    ...awaitPage(isSettings(props.route) ? { name: "settings", lazy: SettingsPage } : undefined, model.loadedPages, (name) => BodyMessage.LoadedPage({ name })),
    // Captured, so a sequence such as g then t runs before a page's own t.
    HtmlSubscription.keySequences(shortcutsFor(model.menuOpen), { capture: true }),
    pastedLinks,
    // Pointing at or focusing an item's link starts loading it, so it's usually here by the click.
    Router.prefetch(AppRoute, {
      Library: none,
      Folder: none,
      Pinned: none,
      Later: none,
      Archive: none,
      Trash: none,
      Shuffle: none,
      Item: (route) => [Router.page(ItemPage, { id: route.params.id, edit: route.search.edit === "note" })],
      Add: none,
      Settings: preloadSettings,
      SettingsPage: preloadSettings,
      SignIn: none,
      SignUp: none,
      Password: none,
      Setup: none,
      Consent: none,
      Device: none,
      Share: none,
      NotFound: none
    })
  ],
  view: (h, model) => {
    const route = h.props.route
    const targets = route._tag === "Item"
      ? [route.params.id]
      : model.selection.route === routeKey(route)
      ? model.selection.ids
      : []
    const sidebarOpen = h.reads.sidebarOpen
    const press = (message: BodyMessage) => ({ Pressed: () => message })
    return TooltipProvider(h, { props: {}, view: () => h.div.class("workspace", model.menuOpen && "menu-open", !sidebarOpen && "sidebar-closed").children(
      h.a.class("skip-link").attr("href", "#main").children(strings.skipToContent),
      h.header.class("mobile-bar").children(
        IconButton(h, {
          key: "menu",
          props: { label: model.menuOpen ? strings.library.closeMenu : strings.library.menu, icon: model.menuOpen ? "x" : "menu", expanded: model.menuOpen, controls: "sidebar" },
          onEmit: press(BodyMessage.ClickedMenu())
        }),
        h.a.class("wordmark").attr("href", AppRoute.Library.href()).children(logo(h), strings.appName),
        IconButton(h, { key: "mobile-palette", props: { label: strings.library.commandPalette, icon: "command" }, onEmit: press(BodyMessage.PressedPalette()) })
      ),
      // The logo, then search, add and the sidebar button. Closed, only the sidebar button stays.
      h.div.class("app-brand").children(
        sidebarOpen && h.a.class("wordmark").attr("href", AppRoute.Library.href()).children(logo(h), h.span(strings.appName)),
        h.div.class("app-brand-actions").children(
          sidebarOpen && IconButton(h, {
            key: "search",
            props: { label: strings.sidebar.search, icon: "search", keys: [modKey, "K"], ariaKeys: "Meta+K Control+K" },
            onEmit: press(BodyMessage.PressedPalette())
          }),
          sidebarOpen && IconButton(h, { key: "add", props: { label: strings.sidebar.add, icon: "plus", keys: ["N"] }, onEmit: press(go("add")) }),
          IconButton(h, {
            key: "sidebar",
            props: { label: sidebarOpen ? strings.sidebar.hide : strings.sidebar.show, icon: "panel", keys: ["["], expanded: sidebarOpen, controls: "sidebar", className: "sidebar-toggle" },
            onEmit: press(BodyMessage.ToggledSidebar())
          })
        )
      ),
      h.aside.class("sidebar").id("sidebar").children(
        Sidebar(h, {
          props: { route },
          onEmit: { Navigated: () => BodyMessage.ClosedMenu() }
        })
      ),
      model.menuOpen && h.div.class("scrim").attr("aria-hidden", "true").on("click", BodyMessage.ClosedMenu()),
      h.main.class("main").id("main").attr("tabindex", "-1").children(page(h, route, h.props.user, h.reads.preview)),
      // Shown by main.ts while the browser is offline.
      h.p.class("offline-note").attr("role", "status").children(strings.offline),
      CommandPalette(h, {
        props: { open: model.palette.open, mode: model.palette.mode, route, targets },
        onEmit: {
          Closed: () => BodyMessage.ClosedPalette(),
          ChangedMode: ({ mode }) => BodyMessage.ChangedPaletteMode({ mode })
        }
      })
    ) })
  }
}).pipe(
  Component.provide(Layer.mergeAll(UndoLast.layer, SaveLink.layer, UploadFiles.layer, ListFolders.layer, GetSettings.layer, UpdateSettings.layer, GetItem.layer, RelatedItems.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer)))
)

const page = (
  h: Html.H<BodyMessage>,
  route: AppRoute,
  user: typeof UserSchema.Type,
  preview: Option.Option<Item>
) => {
  switch (route._tag) {
    case "Library":
    case "Folder":
    case "Pinned":
    case "Later":
    case "Archive":
    case "Trash":
    case "SignIn":
    case "SignUp":
    case "Password":
    case "Setup": {
      const libraryRoute = route._tag === "SignIn" || route._tag === "SignUp" || route._tag === "Password" || route._tag === "Setup" ? AppRoute.Library({ search: {} }) : route
      return LibraryPage(h, {
        key: AppRoute.printPath(libraryRoute),
        props: { route: libraryRoute },
        onEmit: {
          SelectionChanged: ({ ids }) => BodyMessage.SelectionChanged({ ids }),
          RequestedPalette: ({ mode }) => BodyMessage.RequestedPalette({ mode })
        }
      })
    }
    case "Item":
      return ItemPage(h, { key: route.params.id, props: { id: route.params.id, edit: route.search.edit === "note", preview } })
    case "Add":
      return AddPage(h, {})
    case "Shuffle":
      return ShufflePage(h, {})
    case "Settings":
    case "SettingsPage":
      return SettingsPage(h, {
        props: { email: user.email, isAdmin: user.role === "admin", section: route._tag === "Settings" ? null : route.params.section },
        onEmit: { RequestedSignOut: () => BodyMessage.RequestedSignOut() },
        fallback: lazyFallback(h, false)
      })
    case "Share":
      return SharePage(h, { key: AppRoute.printPath(route), props: route.search })
    case "Consent":
    case "Device":
    case "NotFound":
      return notFound(h)
  }
}

const notFound = (h: Html.H<BodyMessage>) => [
  appBar(h, { title: strings.notFound.title }),
  h.section.class("page").children(
    h.a.attr("href", AppRoute.Library.href()).children(strings.notFound.back)
  )
]

const WorkspaceMessage = UiSchema.TaggedEnum({
  ClickedToastUndo: { toastId: Schema.String },
  ClickedReload: {},
  RequestedSignOut: {}
})

/** Opens the newest version, on the same page. */
class ReloadApp extends Command.Service<ReloadApp>()("aruvi/ReloadApp", {}) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.sync(() => location.reload())))
}

/**
 * The root of the signed-in app. It owns the toasts, the change log behind
 * Undo, and the live connection to the server.
 */
export const Workspace = Html.component({
  name: "Workspace",
  props: Schema.Struct({ route: AppRoute, user: UserSchema }),
  model: Schema.Null,
  message: WorkspaceMessage,
  events: WorkspaceEvents
}).make({
  init: () => null,
  update: ($, message) =>
    WorkspaceMessage.match(message, {
      ClickedToastUndo: ({ toastId }) => $.run(UndoChange.make({ activityId: toastId.slice(undoToastPrefix.length) })),
      ClickedReload: () => $.run(ReloadApp.make({})),
      RequestedSignOut: () => $.emit(WorkspaceEvents.RequestedSignOut())
    }),
  view: (h) =>
    ToastProvider(h, {
      props: { limit: 3, swipeDirections: ["right", "down"] },
      view: (toasts) =>
        h.div(
          WorkspaceBody(h, {
            props: { route: h.props.route, user: h.props.user },
            onEmit: { RequestedSignOut: () => WorkspaceMessage.RequestedSignOut() }
          }),
          ToasterRelay(h, {}),
          toasts.viewport(h.div.class("toasts")).children(
            toasts.toasts.map((toast) =>
              toasts.root({ element: h.div.class("toast"), toast }).children(
                toasts.title({ element: h.p.class("toast-title"), toast }).children(toast.title),
                toast.description !== undefined && toasts.description({ element: h.p.class("toast-description"), toast }).children(toast.description),
                h.div.class("toast-actions").children(
                  toast.id.startsWith(undoToastPrefix) &&
                    toasts.action({ element: h.button.class("button", "small"), toast })
                      .on("click", WorkspaceMessage.ClickedToastUndo({ toastId: toast.id }))
                      .children(icon(h, "undo"), strings.changes.undo),
                  toast.id === UPDATE_TOAST &&
                    toasts.action({ element: h.button.class("button", "small"), toast })
                      .on("click", WorkspaceMessage.ClickedReload())
                      .children(strings.changes.reload),
                  toasts.close({ element: h.button.class("icon-button", "small").attr("aria-label", strings.changes.dismiss), toast })
                    .children(icon(h, "x"))
                )
              )
            )
          )
        )
    })
}).pipe(
  Component.provide(
    Layer.mergeAll(UndoChange.layer, ReloadApp.layer, LiveUpdates).pipe(
      Layer.provideMerge(ChangeLog.layer),
      Layer.provideMerge(Toaster.layer),
      Layer.provideMerge(ApiClient.layer)
    )
  )
)
