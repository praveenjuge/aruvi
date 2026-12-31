package com.praveenjuge.aruvi

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch

/** Sends what's still waiting once there's a connection, with the app closed too. */
class SendJob : JobService() {
    private var sending: Job? = null

    override fun onStartJob(job: JobParameters): Boolean {
        val store = (application as AruviApp).session.store ?: return false
        sending = MainScope().launch { jobFinished(job, !store.send()) }
        return true
    }

    /** One that was cut off goes again, and its id keeps it from being saved twice. */
    override fun onStopJob(job: JobParameters): Boolean { sending?.cancel(); return true }

    companion object {
        private const val ID = 1
        fun plan(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java)
            if (jobs.getPendingJob(ID) == null) jobs.schedule(JobInfo.Builder(ID, ComponentName(context, SendJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL).setPersisted(true).build())
        }
    }
}
