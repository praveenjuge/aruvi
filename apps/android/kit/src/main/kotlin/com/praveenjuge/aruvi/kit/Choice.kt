package com.praveenjuge.aruvi.kit

/** Something picked here, which an older answer from the server must not take back. For one thread. */
class Choice {
    private var picks = 0
    private var sending = 0

    /** Sends what was picked. */
    suspend fun <T> send(work: suspend () -> T): T {
        picks++
        sending++
        try { return work() } finally { sending-- }
    }

    /** What the server says, or nothing if it may have answered before it took in what was picked. */
    suspend fun <T> read(ask: suspend () -> T): T? {
        val before = picks
        val wasSending = sending > 0
        val answer = ask()
        return if (wasSending || picks != before) null else answer
    }
}
