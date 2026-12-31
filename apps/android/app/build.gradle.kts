import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

/** Your upload key: `ARUVI_UPLOAD_STORE` and the rest in the environment, or in signing.properties, which git ignores. */
val signing = Properties().apply { rootDir.resolve("signing.properties").takeIf { it.exists() }?.reader()?.use(::load) }
fun upload(setting: String, name: String): String? = System.getenv(setting) ?: signing.getProperty(name)

// Read this way, Gradle notices a new version. Its cache would keep the old one.
val packageJson = providers.fileContents(layout.projectDirectory.file("../../../package.json")).asText
val aruviVersion = (JsonSlurper().parseText(packageJson.get()) as Map<*, *>)["version"] as String

android {
    namespace = "com.praveenjuge.aruvi"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }
    defaultConfig {
        applicationId = "com.praveenjuge.aruvi"
        minSdk = 34
        targetSdk = 37
        versionName = aruviVersion
        versionCode = aruviVersion.split(".").fold(0) { code, part -> code * 1000 + part.toInt() }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    signingConfigs {
        upload("ARUVI_UPLOAD_STORE", "store")?.let { store ->
            create("upload") {
                storeFile = file(store)
                storePassword = upload("ARUVI_UPLOAD_PASSWORD", "password")
                keyAlias = upload("ARUVI_UPLOAD_ALIAS", "alias") ?: "aruvi"
                keyPassword = upload("ARUVI_UPLOAD_PASSWORD", "password")
            }
        }
    }
    buildTypes {
        debug { buildConfigField("boolean", "ALLOWS_LOCAL", "true") }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("upload")
            buildConfigField("boolean", "ALLOWS_LOCAL", "false")
        }
        // The release as people get it, but able to reach an Aruvi on this machine, to try what R8 may have broken.
        create("rehearsal") {
            initWith(getByName("release"))
            matchingFallbacks += "release"
            signingConfig = signingConfigs.getByName("debug")
            buildConfigField("boolean", "ALLOWS_LOCAL", "true")
        }
    }
    sourceSets.named("rehearsal") { res.directories.add("src/debug/res") }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
    lint {
        warningsAsErrors = true
        // The words come from the iPhone app too, which has some that aren't needed here.
        disable += setOf("UnusedResources", "GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion")
    }
}

/**
 * Writes Android's string files from the iPhone app's catalog, so both say the same in every language.
 * What only Android says is in `strings.json`, by name. A name is the English words: "Read later" is `read_later`.
 */
abstract class WriteStrings : DefaultTask() {
    @get:InputFile @get:PathSensitive(PathSensitivity.NONE) abstract val catalog: RegularFileProperty
    @get:InputFile @get:PathSensitive(PathSensitivity.NONE) abstract val own: RegularFileProperty
    @get:OutputDirectory abstract val into: DirectoryProperty

    private val languages = listOf("en", "es", "de", "fr", "pt", "ja", "ta")

    @TaskAction fun write() {
        val files = languages.associateWith { StringBuilder("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<resources>\n") }
        @Suppress("UNCHECKED_CAST")
        val strings = (JsonSlurper().parse(catalog.get().asFile) as Map<String, Map<String, Map<String, Map<String, Map<String, Any>>>>>).getValue("strings")
        val names = names(strings.keys)
        @Suppress("UNCHECKED_CAST")
        for ((key, entry) in strings) {
            val name = names.getValue(key)
            val all = entry["localizations"].orEmpty()
            for (language in languages) {
                val text = all[language]
                val plural = (text?.get("variations") as? Map<String, Map<String, Map<String, Map<String, String>>>>)?.get("plural")
                val line = if (plural != null) {
                    plural.entries.joinToString("", "    <plurals name=\"$name\">\n", "    </plurals>\n") { (count, form) -> "        <item quantity=\"$count\">${escape(form.getValue("stringUnit").getValue("value"))}</item>\n" }
                } else {
                    val value = (text?.get("stringUnit") as? Map<String, String>)?.get("value") ?: key.takeIf { language == "en" } ?: throw GradleException("“$key” has no $language")
                    "    <string name=\"$name\">${escape(value)}</string>\n"
                }
                files.getValue(language).append(line)
            }
        }
        @Suppress("UNCHECKED_CAST")
        for ((name, entry) in JsonSlurper().parse(own.get().asFile) as Map<String, Map<String, String>>) {
            if (name in names.values) throw GradleException("strings.json has $name, and so does the iPhone app")
            for (language in languages) files.getValue(language).append("    <string name=\"$name\">${escape(entry[language] ?: throw GradleException("$name has no $language"))}</string>\n")
        }
        for ((language, text) in files) {
            val folder = into.get().dir(if (language == "en") "values" else "values-$language").asFile.apply { mkdirs() }
            folder.resolve("strings.xml").writeText(text.append("</resources>\n").toString())
        }
    }

    /** The first words of each key. Where two are the same but for capitals or how they end, the name says which is which. */
    private fun names(keys: Set<String>): Map<String, String> {
        fun plain(key: String) = key.replace(Regex("%(lld|@)"), "x").replace("'", "").lowercase().replace(Regex("[^a-z0-9]+"), "_").trim('_').split("_").take(9).joinToString("_")
        fun ending(key: String) = when (key.last()) { '?' -> "_question"; '…' -> "_more"; '.' -> "_sentence"; else -> "" }
        val same = keys.groupBy(::plain)
        return keys.associateWith { key ->
            val others = same.getValue(plain(key)) - key
            val isTitle = others.any { it.equals(key, ignoreCase = true) } && key.split(" ").all { !it[0].isLowerCase() }
            // Java keeps this word for itself.
            plain(key).replace(Regex("^continue$"), "go_on") + (if (others.isEmpty()) "" else ending(key)) + if (isTitle) "_title" else ""
        }.also { all -> all.entries.groupBy { it.value }.values.firstOrNull { it.size > 1 }?.let { throw GradleException("These have the same name: $it") } }
    }

    private fun escape(text: String): String {
        var count = 0
        return text.replace(Regex("%(?:(\\d+)\\$)?(lld|@)")) { "%${it.groupValues[1].ifEmpty { "${++count}" }}\$${if (it.groupValues[2] == "@") "s" else "d"}" }
            .replace("\\", "\\\\").replace("&", "&amp;").replace("<", "&lt;").replace("'", "\\'").replace("\"", "\\\"").replace("\n", "\\n")
            .replace(Regex("^[@?]")) { "\\${it.value}" }
    }
}

val writeStrings = tasks.register<WriteStrings>("writeStrings") {
    catalog = rootDir.resolve("../ios/Shared/Localizable.xcstrings")
    own = rootDir.resolve("strings.json")
}
androidComponents.onVariants { it.sources.res?.addGeneratedSourceDirectory(writeStrings, WriteStrings::into) }

dependencies {
    implementation(project(":kit"))
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.compose.ui)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.compose)
    implementation(libs.navigation3.runtime)
    implementation(libs.navigation3.ui)
    implementation(libs.core)
    implementation(libs.browser)
    implementation(libs.glance.appwidget)
    implementation(libs.work)
    implementation(libs.coroutines.android)
    implementation(libs.vadivam)
    implementation(libs.commonmark)
    implementation(libs.commonmark.tables)
    implementation(libs.commonmark.strikethrough)
    debugImplementation(libs.compose.ui.test.manifest)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test)
    androidTestImplementation(libs.test.ext)
    androidTestImplementation(libs.test.runner)
}
