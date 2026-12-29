package com.filmsammlung.chvklm

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.webkit.WebView
import android.widget.Toast
import androidx.annotation.VisibleForTesting
import androidx.core.content.FileProvider
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.Executors
import org.json.JSONObject

class ApkUpdateManager(
  private val context: Context,
  private val activityProvider: () -> Activity?,
  private val webViewProvider: () -> WebView?
) {
  private val executor = Executors.newSingleThreadExecutor()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val updatesDir: File = File(context.cacheDir, "apk_updates")

  @Volatile private var currentStatus: String = "idle"
  @Volatile private var currentErrorCode: String = ""
  @Volatile private var currentErrorDetail: String = ""
  @Volatile private var downloadProgress: Int = 0
  @Volatile private var latestCandidate: ApkUpdateCandidate? = null
  @Volatile private var verifiedApkFile: File? = null
  @Volatile private var pendingInstallAfterPermission: Boolean = false
  @Volatile private var installInFlight: Boolean = false
  @Volatile private var lastCheckedAtMs: Long = 0L

  fun getAppVersionInfoJson(): String {
    val canInstall = canRequestPackageInstalls()
    return JSONObject().apply {
      put("supported", true)
      put("isAndroidApp", true)
      put("packageName", context.packageName)
      put("versionCode", BuildConfig.VERSION_CODE)
      put("versionName", BuildConfig.VERSION_NAME)
      put("canRequestPackageInstalls", canInstall)
      put("manifestUrl", ApkUpdateMetadata.DEFAULT_MANIFEST_URL)
      put("releaseApiUrl", ApkUpdateMetadata.DEFAULT_GITHUB_RELEASE_API_URL)
    }.toString()
  }

  fun getStateJson(): String {
    val cand = latestCandidate
    val hasVerified = verifiedApkFile?.isFile == true
    return JSONObject().apply {
      put("status", currentStatus)
      put("errorCode", currentErrorCode)
      put("errorDetail", currentErrorDetail)
      put("progress", downloadProgress)
      put("installedVersionCode", BuildConfig.VERSION_CODE)
      put("installedVersionName", BuildConfig.VERSION_NAME)
      put("canRequestPackageInstalls", canRequestPackageInstalls())
      put("hasVerifiedApk", hasVerified)
      put("lastCheckedAt", lastCheckedAtMs)
      if (cand != null) {
        put("candidate", JSONObject().apply {
          put("versionCode", cand.versionCode)
          put("versionName", cand.versionName)
          put("sha256", cand.sha256)
          put("releaseNotes", cand.releaseNotes)
          put("tagName", cand.tagName)
          put("sizeBytes", cand.sizeBytes)
          put("source", cand.source)
        })
      } else {
        put("candidate", JSONObject.NULL)
      }
    }.toString()
  }

  fun checkForUpdates(manifestUrlOverride: String? = null) {
    if (currentStatus == "checking" || currentStatus == "downloading" || currentStatus == "verifying") {
      emitState()
      return
    }
    setState(status = "checking", errorCode = "", errorDetail = "", progress = 0)
    executor.execute {
      try {
        val result = fetchUpdateCandidate(manifestUrlOverride)
        lastCheckedAtMs = System.currentTimeMillis()
        when (result) {
          is ApkMetadataParseResult.Valid -> {
            val cand = result.candidate
            if (ApkUpdateMetadata.isNewerVersion(cand.versionCode, BuildConfig.VERSION_CODE)) {
              latestCandidate = cand
              val cached = File(updatesDir, "update-${cand.versionCode}.apk")
              verifiedApkFile = if (cached.isFile && verifyFileSha256(cached, cand.sha256) && verifyArchiveMatchesApp(cached, cand.versionCode) == null) {
                cached
              } else {
                null
              }
              if (verifiedApkFile != null) {
                setState(status = "ready_to_install", progress = 100)
              } else {
                setState(status = "available", progress = 0)
              }
            } else {
              latestCandidate = null
              verifiedApkFile = null
              setState(status = "up_to_date", progress = 0)
            }
          }
          is ApkMetadataParseResult.MissingMetadata -> {
            latestCandidate = null
            verifiedApkFile = null
            setState(status = "error", errorCode = result.reason, errorDetail = result.tagName)
          }
          is ApkMetadataParseResult.Invalid -> {
            latestCandidate = null
            verifiedApkFile = null
            setState(status = "error", errorCode = result.reason)
          }
        }
      } catch (e: Exception) {
        val code = ApkUpdateMetadata.classifyNetworkError(e)
        setState(status = "error", errorCode = code, errorDetail = e.message.orEmpty().take(160))
      }
    }
  }

  fun downloadAndVerify() {
    val cand = latestCandidate
    if (cand == null) {
      setState(status = "error", errorCode = "missing_metadata")
      return
    }
    if (!ApkUpdateMetadata.isAllowedApkUrl(cand.apkUrl) || !ApkUpdateMetadata.isValidSha256(cand.sha256)) {
      setState(status = "error", errorCode = "missing_metadata")
      return
    }
    if (currentStatus == "downloading" || currentStatus == "verifying") {
      emitState()
      return
    }

    setState(status = "downloading", errorCode = "", errorDetail = "", progress = 0)
    executor.execute {
      var partFile: File? = null
      try {
        cleanUpdatesDir()
        updatesDir.mkdirs()
        partFile = File(updatesDir, "update-${cand.versionCode}.apk.part")
        val finalFile = File(updatesDir, "update-${cand.versionCode}.apk")

        val actualSha = downloadWithRedirectsAndHash(cand.apkUrl, partFile) { pct ->
          if (pct != downloadProgress) {
            downloadProgress = pct
            emitState()
          }
        }

        setState(status = "verifying", progress = 100)

        if (!ApkUpdateMetadata.verifySha256(cand.sha256, actualSha)) {
          partFile.delete()
          verifiedApkFile = null
          setState(status = "error", errorCode = "checksum_mismatch", progress = 0)
          return@execute
        }

        val archiveError = verifyArchiveMatchesApp(partFile, cand.versionCode)
        if (archiveError != null) {
          partFile.delete()
          verifiedApkFile = null
          setState(status = "error", errorCode = archiveError, progress = 0)
          return@execute
        }

        if (finalFile.exists()) finalFile.delete()
        if (!partFile.renameTo(finalFile)) {
          partFile.copyTo(finalFile, overwrite = true)
          partFile.delete()
        }
        verifiedApkFile = finalFile
        setState(status = "ready_to_install", progress = 100)
      } catch (e: Exception) {
        partFile?.delete()
        verifiedApkFile = null
        val code = ApkUpdateMetadata.classifyNetworkError(e)
        setState(status = "error", errorCode = code, errorDetail = e.message.orEmpty().take(160), progress = 0)
      }
    }
  }

  @VisibleForTesting
  internal fun buildInstallIntent(apkFile: File): Intent {
    val uri = FileProvider.getUriForFile(
      context,
      "${context.packageName}.fileprovider",
      apkFile
    )
    return Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, "application/vnd.android.package-archive")
      clipData = ClipData.newRawUri("Filmsammlung APK", uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
  }

  fun installVerifiedApk() {
    val cand = latestCandidate
    val apkFile = verifiedApkFile
    if (cand == null || apkFile == null || !apkFile.isFile) {
      setState(status = "error", errorCode = "missing_metadata")
      return
    }
    if (installInFlight) return
    installInFlight = true

    executor.execute {
      try {
        // Re-verify integrity and signing identity off the main thread before installer handoff.
        if (!verifyFileSha256(apkFile, cand.sha256)) {
          apkFile.delete()
          verifiedApkFile = null
          setState(status = "error", errorCode = "checksum_mismatch")
          return@execute
        }
        val archiveError = verifyArchiveMatchesApp(apkFile, cand.versionCode)
        if (archiveError != null) {
          apkFile.delete()
          verifiedApkFile = null
          setState(status = "error", errorCode = archiveError)
          return@execute
        }

        if (!canRequestPackageInstalls()) {
          pendingInstallAfterPermission = true
          setState(status = "permission_required")
          openUnknownSourcesSettings()
          return@execute
        }

        pendingInstallAfterPermission = false
        mainHandler.post {
          try {
            val installIntent = buildInstallIntent(apkFile)
            val targetActivity = activityProvider()
            if (targetActivity != null && !targetActivity.isFinishing && !targetActivity.isDestroyed) {
              targetActivity.startActivity(installIntent)
            } else {
              context.startActivity(installIntent)
            }
            setState(status = "ready_to_install", progress = 100)
          } catch (_: ActivityNotFoundException) {
            setState(status = "error", errorCode = "no_installer")
            Toast.makeText(context, context.getString(R.string.apk_update_no_installer), Toast.LENGTH_LONG).show()
          } catch (e: Exception) {
            setState(status = "error", errorCode = "no_installer", errorDetail = e.message.orEmpty().take(160))
          }
        }
      } finally {
        installInFlight = false
      }
    }
  }

  fun openUnknownSourcesSettings() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    if (verifiedApkFile?.isFile == true && latestCandidate != null) {
      pendingInstallAfterPermission = true
    }
    mainHandler.post {
      try {
        val intent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${context.packageName}")
        ).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val targetActivity = activityProvider()
        if (targetActivity != null && !targetActivity.isFinishing && !targetActivity.isDestroyed) {
          targetActivity.startActivity(intent)
        } else {
          context.startActivity(intent)
        }
      } catch (_: Exception) {
        pendingInstallAfterPermission = false
        setState(status = "error", errorCode = "no_installer")
      }
    }
  }

  fun onHostResume() {
    if (pendingInstallAfterPermission) {
      if (canRequestPackageInstalls()) {
        pendingInstallAfterPermission = false
        installVerifiedApk()
      } else {
        pendingInstallAfterPermission = false
        setState(status = if (verifiedApkFile?.isFile == true) "permission_required" else "idle")
      }
    } else if (currentStatus == "permission_required" && canRequestPackageInstalls()) {
      setState(status = if (verifiedApkFile?.isFile == true) "ready_to_install" else "idle")
    }
  }

  fun clearCachedUpdate() {
    pendingInstallAfterPermission = false
    verifiedApkFile = null
    latestCandidate = null
    cleanUpdatesDir()
    setState(status = "idle", errorCode = "", errorDetail = "", progress = 0)
  }

  private fun canRequestPackageInstalls(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.packageManager.canRequestPackageInstalls()
    } else {
      true
    }
  }

  private fun fetchUpdateCandidate(manifestUrlOverride: String?): ApkMetadataParseResult {
    val overrideUrl = manifestUrlOverride?.trim().orEmpty()
    val manifestUrl = if (overrideUrl.isNotEmpty()) {
      if (!ApkUpdateMetadata.isAllowedApkUrl(overrideUrl)) {
        return ApkMetadataParseResult.Invalid("invalid_url")
      }
      overrideUrl
    } else {
      ApkUpdateMetadata.DEFAULT_MANIFEST_URL
    }

    val manifestText = if (overrideUrl.isNotEmpty()) {
      fetchTextHttps(manifestUrl, accept = "application/json")
    } else {
      try {
        fetchTextHttps(manifestUrl, accept = "application/json")
      } catch (e: Exception) {
        if (ApkUpdateMetadata.classifyNetworkError(e) == "offline") throw e
        null
      }
    }
    if (!manifestText.isNullOrBlank()) {
      val parsed = ApkUpdateMetadata.parseManifestJson(manifestText)
      if (overrideUrl.isNotEmpty() || parsed is ApkMetadataParseResult.Valid || parsed is ApkMetadataParseResult.Invalid) {
        return parsed
      }
    }

    // Fallback to GitHub Releases API (requires explicit versionCode + SHA-256 checksum).
    val releaseJson = fetchTextHttps(
      ApkUpdateMetadata.DEFAULT_GITHUB_RELEASE_API_URL,
      accept = "application/vnd.github+json"
    )
    val companionManifestUrl = ApkUpdateMetadata.findReleaseAssetUrl(releaseJson) { name ->
      name.equals("filmsammlung-update.json", ignoreCase = true) ||
        name.equals("update.json", ignoreCase = true)
    }
    val companionManifest = companionManifestUrl?.let {
      try {
        fetchTextHttps(it, accept = "application/json")
      } catch (_: Exception) {
        null
      }
    }
    val companionChecksumUrl = ApkUpdateMetadata.findReleaseAssetUrl(releaseJson) { name ->
      name.endsWith(".apk.sha256", ignoreCase = true) ||
        name.equals("SHA256SUMS.txt", ignoreCase = true)
    }
    val companionChecksum = companionChecksumUrl?.let {
      try {
        fetchTextHttps(it, accept = "text/plain")
      } catch (_: Exception) {
        null
      }
    }
    return ApkUpdateMetadata.parseGitHubReleaseJson(releaseJson, companionManifest, companionChecksum)
  }

  private fun fetchTextHttps(initialUrl: String, accept: String): String {
    var currentUrl = initialUrl
    for (hop in 0 until MAX_REDIRECTS) {
      if (!ApkUpdateMetadata.isAllowedApkUrl(currentUrl)) {
        throw SecurityException("Disallowed HTTPS host")
      }
      val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = CONNECT_TIMEOUT_MS
        readTimeout = READ_TIMEOUT_MS
        requestMethod = "GET"
        setRequestProperty("Accept", accept)
        setRequestProperty("User-Agent", "Filmsammlung-Android/${BuildConfig.VERSION_NAME}")
      }
      try {
        val code = conn.responseCode
        if (code in 301..308 && code != 304) {
          val location = conn.getHeaderField("Location").orEmpty()
          if (location.isBlank()) throw IllegalStateException("empty_redirect")
          currentUrl = URL(URL(currentUrl), location).toString()
          continue
        }
        if (code == 429 || (code == 403 && conn.getHeaderField("X-RateLimit-Remaining") == "0")) {
          throw IllegalStateException("rate_limited")
        }
        if (code !in 200..299) {
          throw IllegalStateException("http_$code")
        }
        BufferedInputStream(conn.inputStream).use { input ->
          val out = ByteArrayOutputStream()
          val buf = ByteArray(8192)
          var total = 0
          while (true) {
            val read = input.read(buf)
            if (read <= 0) break
            total += read
            if (total > MAX_METADATA_BYTES) {
              throw IllegalStateException("metadata_too_large")
            }
            out.write(buf, 0, read)
          }
          return out.toString(Charsets.UTF_8.name())
        }
      } finally {
        conn.disconnect()
      }
    }
    throw IllegalStateException("too_many_redirects")
  }

  private fun downloadWithRedirectsAndHash(
    initialUrl: String,
    targetFile: File,
    onProgress: (Int) -> Unit
  ): String {
    var currentUrl = initialUrl
    for (hop in 0 until MAX_REDIRECTS) {
      if (!ApkUpdateMetadata.isAllowedApkUrl(currentUrl)) {
        throw SecurityException("Disallowed HTTPS host")
      }
      val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = CONNECT_TIMEOUT_MS
        readTimeout = DOWNLOAD_READ_TIMEOUT_MS
        requestMethod = "GET"
        setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream")
        setRequestProperty("User-Agent", "Filmsammlung-Android/${BuildConfig.VERSION_NAME}")
      }
      try {
        val code = conn.responseCode
        if (code in 301..308 && code != 304) {
          val location = conn.getHeaderField("Location").orEmpty()
          if (location.isBlank()) throw IllegalStateException("empty_redirect")
          currentUrl = URL(URL(currentUrl), location).toString()
          continue
        }
        if (code == 429 || (code == 403 && conn.getHeaderField("X-RateLimit-Remaining") == "0")) {
          throw IllegalStateException("rate_limited")
        }
        if (code !in 200..299) {
          throw IllegalStateException("http_$code")
        }
        val expectedLen = conn.contentLengthLong
        if (expectedLen > MAX_APK_BYTES) {
          throw IllegalStateException("download_too_large")
        }
        val digest = MessageDigest.getInstance("SHA-256")
        BufferedInputStream(conn.inputStream).use { input ->
          FileOutputStream(targetFile).use { output ->
            val buf = ByteArray(16 * 1024)
            var downloaded = 0L
            while (true) {
              val read = input.read(buf)
              if (read <= 0) break
              downloaded += read
              if (downloaded > MAX_APK_BYTES) {
                throw IllegalStateException("download_too_large")
              }
              digest.update(buf, 0, read)
              output.write(buf, 0, read)
              if (expectedLen > 0L) {
                onProgress(((downloaded * 100L) / expectedLen).toInt().coerceIn(0, 100))
              }
            }
          }
        }
        onProgress(100)
        return digest.digest().joinToString("") { "%02x".format(Locale.ROOT, it) }
      } finally {
        conn.disconnect()
      }
    }
    throw IllegalStateException("too_many_redirects")
  }

  private fun verifyFileSha256(file: File, expectedHex: String): Boolean {
    return try {
      val digest = MessageDigest.getInstance("SHA-256")
      file.inputStream().use { input ->
        val buf = ByteArray(16 * 1024)
        while (true) {
          val read = input.read(buf)
          if (read <= 0) break
          digest.update(buf, 0, read)
        }
      }
      val actual = digest.digest().joinToString("") { "%02x".format(Locale.ROOT, it) }
      ApkUpdateMetadata.verifySha256(expectedHex, actual)
    } catch (_: Exception) {
      false
    }
  }

  /**
   * Ensures the downloaded APK matches this app's package name, meets the expected versionCode,
   * and is signed with the same keystore certificate so in-place updates never lose local data.
   */
  private fun verifyArchiveMatchesApp(apkFile: File, expectedVersionCode: Int): String? {
    val pm = context.packageManager
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageManager.GET_SIGNING_CERTIFICATES
    } else {
      @Suppress("DEPRECATION")
      PackageManager.GET_SIGNATURES
    }
    val archiveInfo = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.PackageInfoFlags.of(flags.toLong()))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageArchiveInfo(apkFile.absolutePath, flags)
      }
    } catch (_: Exception) {
      return "invalid_archive"
    } ?: return "invalid_archive"

    if (archiveInfo.packageName != context.packageName) {
      return "package_mismatch"
    }

    val archiveVersionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      archiveInfo.longVersionCode
    } else {
      @Suppress("DEPRECATION")
      archiveInfo.versionCode.toLong()
    }
    if (archiveVersionCode < expectedVersionCode.toLong() || archiveVersionCode <= BuildConfig.VERSION_CODE.toLong()) {
      return "missing_metadata"
    }

    val installedInfo = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(context.packageName, flags)
      }
    } catch (_: Exception) {
      return "signature_mismatch"
    }

    val installedCerts = extractCertSha256Set(installedInfo)
    val archiveCerts = extractCertSha256Set(archiveInfo)
    if (installedCerts.isEmpty() || archiveCerts.isEmpty() || installedCerts.intersect(archiveCerts).isEmpty()) {
      return "signature_mismatch"
    }
    return null
  }

  private fun extractCertSha256Set(info: PackageInfo): Set<String> {
    val sigBytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val signingInfo = info.signingInfo ?: return emptySet()
      val sigs = if (signingInfo.hasMultipleSigners()) {
        signingInfo.apkContentsSigners
      } else {
        signingInfo.signingCertificateHistory
      }
      sigs?.map { it.toByteArray() }.orEmpty()
    } else {
      @Suppress("DEPRECATION")
      info.signatures?.map { it.toByteArray() }.orEmpty()
    }
    return sigBytes.mapNotNull { raw ->
      try {
        MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") { "%02x".format(Locale.ROOT, it) }
      } catch (_: Exception) {
        null
      }
    }.toSet()
  }

  private fun cleanUpdatesDir() {
    if (!updatesDir.exists()) return
    updatesDir.listFiles()?.forEach { file ->
      if (file.isFile) file.delete()
    }
  }

  private fun setState(
    status: String,
    errorCode: String = "",
    errorDetail: String = "",
    progress: Int = downloadProgress
  ) {
    currentStatus = status
    currentErrorCode = errorCode
    currentErrorDetail = errorDetail
    downloadProgress = progress.coerceIn(0, 100)
    emitState()
  }

  private fun emitState() {
    val payload = getStateJson()
    val quoted = JSONObject.quote(payload)
    mainHandler.post {
      val webView = webViewProvider() ?: return@post
      webView.evaluateJavascript(
        "window.onAndroidApkUpdateState && window.onAndroidApkUpdateState($quoted);",
        null
      )
    }
  }

  companion object {
    private const val CONNECT_TIMEOUT_MS = 10_000
    private const val READ_TIMEOUT_MS = 15_000
    private const val DOWNLOAD_READ_TIMEOUT_MS = 30_000
    private const val MAX_REDIRECTS = 5
    private const val MAX_METADATA_BYTES = 2 * 1024 * 1024
    private const val MAX_APK_BYTES = 200L * 1024L * 1024L
  }
}
