package com.praveenjuge.aruvi

import android.app.Application
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.StrictMode
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.lifecycleScope
import androidx.work.Configuration
import com.praveenjuge.aruvi.kit.Client
import kotlinx.coroutines.launch

class AruviApp : Application(), Configuration.Provider {
    /** The widget's library makes jobs of its own, and one with the number of [SendJob] would take its place. */
    override val workManagerConfiguration get() = Configuration.Builder().setJobSchedulerJobIdRange(1000, 100_000).build()

    val session by lazy { Session(this) }

    override fun onCreate() {
        super.onCreate()
        Client.userAgent = "Aruvi/${BuildConfig.VERSION_NAME} (Android; Android ${Build.VERSION.RELEASE})"
        if (BuildConfig.DEBUG) StrictMode.setVmPolicy(StrictMode.VmPolicy.Builder().detectLeakedClosableObjects().penaltyLog().build())
    }
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        window.isNavigationBarContrastEnforced = false
        val session = (application as AruviApp).session
        // One that Android starts again has been where it was asked to go.
        if (savedInstanceState == null) session.door = intent.data
        // The language may be another one now.
        session.showOutside()
        lifecycleScope.launch { ReadLaterWidget.preview(this@MainActivity) }
        setContent { AruviTheme { Root(session) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.data?.let { (application as AruviApp).session.door = it }
    }
}
