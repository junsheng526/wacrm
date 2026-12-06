package com.wacrm.android

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import com.wacrm.android.di.AppContainer
import com.wacrm.android.fcm.NotificationHelper

class WacrmApplication : Application(), ImageLoaderFactory {

    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        NotificationHelper.ensureChannel(this)
        container = AppContainer(this)
    }

    override fun newImageLoader(): ImageLoader = container.imageLoader
}
