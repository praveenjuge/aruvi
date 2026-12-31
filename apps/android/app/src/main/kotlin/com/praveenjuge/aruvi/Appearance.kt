package com.praveenjuge.aruvi

import android.app.LocaleManager
import android.app.UiModeManager
import android.content.Context
import android.os.LocaleList
import androidx.annotation.StringRes
import androidx.core.content.edit

/** Light or dark, on this device only. The account's own theme is the web's. Android remembers it for the whole app, its first screen too. */
enum class Theme(private val mode: Int, @param:StringRes val label: Int) {
    System(UiModeManager.MODE_NIGHT_AUTO, R.string.system), Light(UiModeManager.MODE_NIGHT_NO, R.string.light), Dark(UiModeManager.MODE_NIGHT_YES, R.string.dark);

    fun use(context: Context) {
        // Android can say what the theme is now, but not what was asked for.
        choices(context).edit { putString("theme", name) }
        context.getSystemService(UiModeManager::class.java).setApplicationNightMode(mode)
    }

    companion object {
        private fun choices(context: Context) = context.getSharedPreferences("look", Context.MODE_PRIVATE)
        fun picked(context: Context) = choices(context).getString("theme", null).let { name -> entries.firstOrNull { it.name == name } } ?: System
    }
}

/** The language Aruvi is in. Android keeps the choice, so it's the same one as in Android's Settings, under Aruvi. */
object Language {
    val all = listOf("en" to "English", "es" to "Español", "de" to "Deutsch", "fr" to "Français", "pt" to "Português", "ja" to "日本語", "ta" to "தமிழ்")

    /** What was chosen here or in Android's Settings, and nothing when it follows the device. */
    fun picked(context: Context): String? = context.getSystemService(LocaleManager::class.java).applicationLocales.let { if (it.isEmpty) null else it[0].language }
    fun use(language: String?, context: Context) {
        context.getSystemService(LocaleManager::class.java).applicationLocales = if (language == null) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(language)
    }
}
