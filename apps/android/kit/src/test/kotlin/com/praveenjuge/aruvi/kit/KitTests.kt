package com.praveenjuge.aruvi.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

class KitTests {
    @Test fun aTypedAddressIsHttpsAndOnlyThisMachineMayDoWithout() {
        assertEquals("https://aruvi.example.com", Address.origin(" Aruvi.Example.com/items?a=b "))
        assertEquals("https://aruvi.example.com", Address.origin("http://aruvi.example.com:80"))
        assertEquals("https://aruvi.example.com:8443", Address.origin("https://aruvi.example.com:8443"))
        assertEquals("http://localhost:4100", Address.origin("localhost:4100", allowsLocal = true))
        for (wrong in listOf("", "localhost:4100", "aruvi", "a b.com", "ftp://a.com", "https://me:word@a.com", ".com", "a.")) assertNull(wrong, Address.origin(wrong))
    }

    @Test fun findsTheLinkInWhatWasShared() {
        assertEquals("https://a.com/b", Address.link("Look at this: https://a.com/b."))
        assertEquals("a.com/b", Address.link(" a.com/b "))
        assertNull(Address.link("just words"))
        assertNull(Address.web("javascript:alert(1)"))
        assertNull(Address.web("https:"))
    }

    @Test fun idsMadeLaterSortLater() {
        val id = newId(1)
        assertTrue(id, Regex("[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}").matches(id))
        assertTrue(newId(1000) < newId(1001))
    }

    @Test fun readsAnItemFromAnotherVersionOfAruvi() {
        val detail = json.decodeFromString<ItemDetail>("""{"id":"a","type":"hologram","title":null,"state":"new","tags":[{"name":"x"},{"no":1}],"content":"Hi","highlights":[{"id":"h","quote":"Hi"},7],"more":{}}""")
        assertEquals(ItemType.Other, detail.item.type)
        assertEquals(ItemState.Active, detail.item.state)
        assertEquals(listOf("x"), detail.item.tags.map { it.name })
        assertEquals(listOf("h"), detail.highlights.map { it.id })
        assertEquals(detail, json.decodeFromString<ItemDetail>(json.encodeToString(detail)))
    }

    @Test fun aNoteIsCalledByItsFirstWords() {
        val item = Item.new("a", ItemType.Note, note = "\n# Dal\n- 1 cup *toor* dal")
        assertEquals("Dal", item.displayTitle)
        assertEquals("- 1 cup toor dal", item.blurb)
    }

    @Test fun aFolderHasTheColourItHasOnTheWeb() {
        // The same sum as `tone` in apps/web/src/components/Folders.ts.
        fun web(id: String) = Tone.entries[(id.fold(0L) { sum, letter -> (sum * 31 + letter.code) and 0xFFFFFFFF } % 6).toInt()]
        for (id in listOf("a", "019b7a2c-1111-7000-8000-000000000000", "folder")) assertEquals(web(id), Tone.ofFolder(id))
    }

    @Test fun foldersWithoutTheirParentStillShow() {
        val rows = listOf(Folder("b", "B", "a"), Folder("a", "A"), Folder("c", "C", "gone"), Folder("s", "S", query = "x")).tree(filing = true)
        assertEquals(listOf("a" to 0, "b" to 1, "c" to 0), rows.map { it.folder.id to it.depth })
    }

    @Test fun findsAHighlightWhereTheWebDoes() {
        val text = "•\tOne two\nthree. One two three."
        val finder = HighlightFinder(text, skipping = listOf(0..1))
        assertEquals("One two\nthree", text.substring(finder.find("One  two three", "")!!))
        assertEquals(17, finder.find("One two three", "two three. ")!!.first)
        assertNull(finder.find("four", ""))
        assertNull(finder.find(" ", ""))
    }

    @Test fun aSearchSaysOnlyWhatThisDeviceKnows() {
        val item = Item.new("a", ItemType.Link, title = "Local first").copy(tags = listOf(ItemTag("code/web")), readLaterAt = 1)
        assertEquals(true, ItemQuery(Place.Tagged("code")).holds(item, emptyList()))
        assertEquals(false, ItemQuery(Place.Tagged("cod")).holds(item, emptyList()))
        assertNull(ItemQuery(Place.Fixed.Everything, text = "local").holds(item, emptyList()))
        assertNull(ItemQuery(Place.InFolder("s")).holds(item, listOf(Folder("s", query = "x"))))
        assertTrue(ItemQuery(Place.Fixed.Later, text = "LOCAL type:link").finds(item, emptyList()))
        assertFalse(ItemQuery(Place.Fixed.Later, text = "remote").finds(item, emptyList()))
        assertEquals("tag:\"a b\" type:pdf is:pinned words", ItemQuery(Place.Tagged("a b"), Narrowing(ItemType.Pdf, setOf(Narrowing.Status.Pinned)), "words").q)
    }

    @Test fun clearingIsNotTheSameAsLeavingAlone() {
        val item = Item.new("a", ItemType.Note).copy(folderId = "f", remindAt = 5)
        assertEquals("f", Patch(title = "T").on(item).folderId)
        assertNull(Patch(folder = "").on(item).folderId)
        assertNull(Patch(remindAt = 0).on(item).remindAt)
        assertEquals("{folderId=null}", Patch(folder = "").body.toString())
    }

    @Test fun aFolderSaysWhereItIs() {
        val all = listOf(Folder("a", "Trips"), Folder("b", "Japan", "a"), Folder("c", "Kyoto", "b"), Folder("d", "Loop", "e"), Folder("e", "Pool", "d"))
        assertEquals("Trips / Japan / Kyoto", all.path("c"))
        assertEquals(setOf("a", "b", "c"), all.inside("a"))
        // Two that are in each other never end.
        assertTrue(all.path("d").endsWith("Loop"))
        assertEquals(setOf("d", "e"), all.inside("d"))
    }

    @Test fun tellsAFileByHowItStarts() {
        fun kind(vararg bytes: Int) = FileKind.of(ByteArray(bytes.size) { bytes[it].toByte() })
        assertEquals(FileKind.Jpeg, kind(0xFF, 0xD8, 0xFF, 0xE0))
        assertEquals(FileKind.Png, kind(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))
        assertEquals(FileKind.Webp, FileKind.of("RIFF....WEBP".toByteArray()))
        assertEquals(FileKind.Pdf, FileKind.of("%PDF-1.7".toByteArray()))
        assertNull(FileKind.of("RIFF....WAVE".toByteArray()))
        assertNull(FileKind.of("%PD".toByteArray()))
    }

    @Test fun groupsChangesByTheDayTheyWereMadeHere() {
        val page = json.decodeFromString<ActivityPage>("""{"entries":[
            {"id":"a","actorKind":"agent","clientName":"Helper","summary":"Added","itemIds":["x"],"canUndo":true,"createdAt":1798675200000},
            {"id":"b","actorKind":"robot","summary":"Tidied","itemIds":["x","y"],"canRedo":true,"createdAt":1798671600000},{"summary":"no id"}],"nextOffset":50}""")
        assertEquals(listOf(ActivityEntry.Actor.Agent, ActivityEntry.Actor.System), page.entries.map { it.actor })
        assertEquals(listOf("x" to false, null to true), page.entries.map { it.itemId to it.again })
        assertEquals(1, page.entries.byDay(ZoneId.of("Asia/Kolkata")).size)
        assertEquals(listOf("a", "b"), page.entries.byDay(ZoneId.of("UTC")).map { it.second.single().id })
    }

    @Test fun storageAddsUpAndReadsAnOlderAnswer() {
        val usage = json.decodeFromString<StorageUsage>("""{"items":{"count":2,"bytes":10},"files":{"count":1,"bytes":30},"searchIndex":5,"total":45,"room":{"used":30,"limit":null}}""")
        assertEquals(45, usage.parts.sumOf { it.second })
        assertNull(usage.room.limit)
        assertEquals(0, usage.trash.count)
    }
}
