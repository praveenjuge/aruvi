package com.praveenjuge.aruvi

import android.app.Application
import android.os.Build
import android.os.Bundle
import android.os.StrictMode
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.praveenjuge.aruvi.kit.Client

class AruviApp : Application() {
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
        setContent { AruviTheme { Root((application as AruviApp).session) } }
    }
}
