package com.ivy.wallet

import android.app.Application
import androidx.hilt.work.HiltWorkerFactory
import androidx.work.Configuration
import com.ivy.base.legacy.appContext
import dagger.hilt.android.HiltAndroidApp
import timber.log.Timber
import timber.log.Timber.DebugTree
import javax.inject.Inject

/**
 * Created by iliyan on 24.02.18.
 */
@HiltAndroidApp
class IvyAndroidApp : Application(), Configuration.Provider {
    @Inject
    lateinit var workerFactory: HiltWorkerFactory

    @Inject
    lateinit var syncEngine: com.ivy.data.sync.SyncEngine

    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder()
            .setWorkerFactory(workerFactory)
            .build()

    override fun onCreate() {
        super.onCreate()
        appContext = this

        if (BuildConfig.DEBUG) {
            Timber.plant(DebugTree())
        }

        // Notify when the server logs an entry from a bank email (amount, title, category).
        val notifier = AutoEntryNotifier(this)
        syncEngine.onAutoEntries = { notifier.show(it) }
        syncEngine.onSignedInHook = { SyncService.start(this) }
        SyncWorker.schedule(this) // also catches changes while the app is closed (about every 15 min)
        syncEngine.start() // no-op until the user signs in under Settings > Cloud sync
    }
}
