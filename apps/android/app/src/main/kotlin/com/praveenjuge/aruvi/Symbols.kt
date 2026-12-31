package com.praveenjuge.aruvi

import com.praveenjuge.aruvi.kit.ItemType
import com.praveenjuge.vadivam.R
import com.praveenjuge.vadivam.VadivamIcons
import com.praveenjuge.vadivam.icons.*

/** Every icon the app shows, from Vadivam. The same ones as on an iPhone: `apps/ios/scripts/icons.txt`. */
object Symbols {
    val everything get() = VadivamIcons.Inbox
    val explore get() = VadivamIcons.Compass
    val add get() = VadivamIcons.Plus
    val later get() = VadivamIcons.BookOpen
    val read get() = VadivamIcons.BookCheck
    val pin get() = VadivamIcons.Pin
    val unpin get() = VadivamIcons.PinOff
    val archive get() = VadivamIcons.Archive
    val unarchive get() = VadivamIcons.ArchiveArrowUp
    val trash get() = VadivamIcons.Trash
    val restore get() = VadivamIcons.RotateCcw
    val folder get() = VadivamIcons.Folder
    val folderSearch get() = VadivamIcons.FolderSearch
    val tag get() = VadivamIcons.Hash
    val link get() = VadivamIcons.Link
    val note get() = VadivamIcons.StickyNote
    val image get() = VadivamIcons.Image
    val pdf get() = VadivamIcons.FileText
    val search get() = VadivamIcons.Search
    val settings get() = VadivamIcons.Settings
    val sliders get() = VadivamIcons.SlidersHorizontal
    val grid get() = VadivamIcons.LayoutGrid
    val list get() = VadivamIcons.List
    val more get() = VadivamIcons.EllipsisVertical
    val external get() = VadivamIcons.ExternalLink
    val share get() = VadivamIcons.Share
    val copy get() = VadivamIcons.Copy
    val pencil get() = VadivamIcons.Pencil
    val highlighter get() = VadivamIcons.Highlighter
    val clock get() = VadivamIcons.Clock
    val info get() = VadivamIcons.Info
    val check get() = VadivamIcons.Check
    val close get() = VadivamIcons.X
    val back get() = VadivamIcons.ArrowLeft
    val user get() = VadivamIcons.CircleUser
    val logout get() = VadivamIcons.LogOut
    val offline get() = VadivamIcons.CloudOff
    val mail get() = VadivamIcons.Mail
    val newest get() = VadivamIcons.CalendarArrowDown
    val oldest get() = VadivamIcons.CalendarArrowUp
    val title get() = VadivamIcons.ArrowDownAZ
    val site get() = VadivamIcons.Globe
    val untagged get() = VadivamIcons.Tag
    val unfiled get() = VadivamIcons.FolderX
    val broken get() = VadivamIcons.LinkBroken
    val fetching get() = VadivamIcons.Hourglass
    val unsent get() = VadivamIcons.CloudUpload
    val problem get() = VadivamIcons.CircleExclamationPoint
    val folders get() = VadivamIcons.Folders
    val folderPlus get() = VadivamIcons.FolderPlus
    val tags get() = VadivamIcons.Tags
    val shuffle get() = VadivamIcons.Shuffle
    val refresh get() = VadivamIcons.RefreshCw
    val camera get() = VadivamIcons.Camera
    val activity get() = VadivamIcons.ListClock
    val agent get() = VadivamIcons.Bot
    val undo get() = VadivamIcons.Undo2
    val redo get() = VadivamIcons.Redo2
    val language get() = VadivamIcons.Languages
    val theme get() = VadivamIcons.SunMoon
    val light get() = VadivamIcons.Sun
    val dark get() = VadivamIcons.Moon
    val device get() = VadivamIcons.Smartphone
    val storage get() = VadivamIcons.HardDrive
    val snapshot get() = VadivamIcons.ScanText
    val paste get() = VadivamIcons.ClipboardPaste
}

/** The same icons as files, which is what a widget takes. */
object Drawings {
    val later = R.drawable.vadivam_book_open
    fun of(type: ItemType) = when (type) {
        ItemType.Link -> R.drawable.vadivam_link
        ItemType.Note, ItemType.Other -> R.drawable.vadivam_sticky_note
        ItemType.Image -> R.drawable.vadivam_image
        ItemType.Pdf -> R.drawable.vadivam_file_text
    }
}
