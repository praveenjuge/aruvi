package com.praveenjuge.aruvi.kit

/**
 * What was just taken back here. Until the server has taken it in, its answers still have the change, and an item that
 * came back would go and come again, with its menu closing under the finger.
 */
class Undone {
    private class Held(val items: Map<String, Item?>)
    private var held = emptyList<Held>()

    /** Holds items as they are again, or nothing for one that's gone again. What it gives back lets go of them. */
    fun hold(items: Map<String, Item?>): () -> Unit {
        val one = Held(items)
        held = held + one
        return { held = held - one }
    }

    /** What the server says of an item, unless it was just taken back. Nothing for one that's gone again. */
    fun over(item: Item): Item? = held.lastOrNull { item.id in it.items }.let { if (it == null) item else it.items[item.id] }

    /** The server's list, with what came back where it's shown now. */
    fun into(list: List<String>, shown: List<String>): List<String> {
        val back = shown.withIndex().filter { (_, id) -> id !in list && held.lastOrNull { id in it.items }?.items?.get(id) != null }
        return list.toMutableList().apply { for ((index, id) in back) add(minOf(index, size), id) }
    }
}
