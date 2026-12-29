package com.filmsammlung.chvklm

import java.net.URI
import java.security.MessageDigest
import java.util.Locale
import org.json.JSONObject

data class ApkUpdateCandidate(
  val versionCode: Int,
  val versionName: String,
  val apkUrl: String,
  val sha256: String,
  val releaseNotes: String = "",
  val tagName: String = "",
  val sizeBytes: Long = 0L,
  val source: String = "manifest"
)

sealed class ApkMetadataParseResult {
  data class Valid(val candidate: ApkUpdateCandidate) : ApkMetadataParseResult()
  data class MissingMetadata(val reason: String, val tagName: String = "") : ApkMetadataParseResult()
  data class Invalid(val reason: String) : ApkMetadataParseResult()
}

object ApkUpdateMetadata {
  const val EXPECTED_PACKAGE = "com.filmsammlung.chvklm"
  const val DEFAULT_MANIFEST_URL =
    "https://github.com/Filmsammlung/Filmsammlung-app/releases/latest/download/filmsammlung-update.json"
  const val DEFAULT_GITHUB_RELEASE_API_URL =
    "https://api.github.com/repos/Filmsammlung/Filmsammlung-app/releases/latest"

  val ALLOWED_HOSTS: Set<String> = setOf(
    "github.com",
    "api.github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "filmsammlung.github.io"
  )

  private val SHA256_HEX_RE = Regex("^[a-fA-F0-9]{64}$")
  private val BODY_VERSION_CODE_RE = Regex(
    """(?im)\bversion[_ -]?code\s*[:=]\s*([0-9]{1,9})\b"""
  )
  private val BODY_SHA256_RE = Regex(
    """(?im)\bsha[-_ ]?256\s*[:=]\s*([a-fA-F0-9]{64})\b"""
  )
  private val CHECKSUM_FILE_RE = Regex("""\b([a-fA-F0-9]{64})\b""")

  fun isValidSha256(raw: String?): Boolean {
    if (raw.isNullOrBlank()) return false
    return SHA256_HEX_RE.matches(raw.trim())
  }

  fun normalizeSha256(raw: String?): String? {
    val cleaned = raw?.trim()?.removePrefix("sha256:")?.removePrefix("SHA256:")?.trim().orEmpty()
    return if (SHA256_HEX_RE.matches(cleaned)) cleaned.lowercase(Locale.ROOT) else null
  }

  fun extractSha256FromChecksumText(raw: String?): String? {
    if (raw.isNullOrBlank()) return null
    val firstLine = raw.lineSequence().firstOrNull { it.isNotBlank() }?.trim().orEmpty()
    return CHECKSUM_FILE_RE.find(firstLine)?.groupValues?.getOrNull(1)?.lowercase(Locale.ROOT)
  }

  fun verifySha256(expectedHex: String?, actualHex: String?): Boolean {
    val exp = normalizeSha256(expectedHex) ?: return false
    val act = normalizeSha256(actualHex) ?: return false
    return MessageDigest.isEqual(
      exp.toByteArray(Charsets.US_ASCII),
      act.toByteArray(Charsets.US_ASCII)
    )
  }

  fun isNewerVersion(remoteVersionCode: Int, installedVersionCode: Int): Boolean {
    return remoteVersionCode > 0 && remoteVersionCode > installedVersionCode
  }

  fun isAllowedApkUrl(urlString: String?): Boolean {
    val trimmed = urlString?.trim().orEmpty()
    if (trimmed.isEmpty()) return false
    return try {
      val uri = URI(trimmed)
      val scheme = uri.scheme?.lowercase(Locale.ROOT)
      val host = uri.host?.lowercase(Locale.ROOT)
      val validPort = uri.port == -1 || uri.port == 443
      scheme == "https" &&
        !host.isNullOrBlank() &&
        uri.userInfo == null &&
        validPort &&
        ALLOWED_HOSTS.contains(host)
    } catch (_: Exception) {
      false
    }
  }

  fun classifyNetworkError(error: Throwable): String {
    val msg = error.message.orEmpty()
    return when {
      error is SecurityException -> "invalid_url"
      msg == "download_too_large" -> "download_too_large"
      msg == "rate_limited" || msg == "http_429" -> "rate_limited"
      error is java.net.UnknownHostException ||
        error is java.net.ConnectException ||
        error is java.net.SocketTimeoutException ||
        error is java.net.NoRouteToHostException -> "offline"
      else -> "network_error"
    }
  }

  fun parseManifestJson(rawJson: String, expectedPackage: String = EXPECTED_PACKAGE): ApkMetadataParseResult {
    val obj = try {
      JSONObject(rawJson)
    } catch (_: Exception) {
      return ApkMetadataParseResult.Invalid("invalid_json")
    }

    val pkg = obj.optString("packageName", "").trim()
    if (pkg.isNotEmpty() && pkg != expectedPackage) {
      return ApkMetadataParseResult.Invalid("package_mismatch")
    }

    val versionCode = obj.optInt("versionCode", -1)
    if (versionCode <= 0) {
      return ApkMetadataParseResult.MissingMetadata("missing_version_code")
    }

    val versionName = obj.optString("versionName", "").trim().ifBlank { versionCode.toString() }
    val apkUrl = obj.optString("apkUrl", "").trim()
    if (apkUrl.isEmpty()) {
      return ApkMetadataParseResult.MissingMetadata("missing_apk_url")
    }
    if (!isAllowedApkUrl(apkUrl)) {
      return ApkMetadataParseResult.Invalid("invalid_url")
    }

    val sha256 = normalizeSha256(obj.optString("sha256", ""))
      ?: return ApkMetadataParseResult.MissingMetadata("missing_checksum")

    val releaseNotes = obj.optString("releaseNotes", "").trim()
    val tagName = obj.optString("tagName", "").trim()
    val sizeBytes = obj.optLong("sizeBytes", 0L).coerceAtLeast(0L)

    return ApkMetadataParseResult.Valid(
      ApkUpdateCandidate(
        versionCode = versionCode,
        versionName = versionName,
        apkUrl = apkUrl,
        sha256 = sha256,
        releaseNotes = releaseNotes,
        tagName = tagName,
        sizeBytes = sizeBytes,
        source = "manifest"
      )
    )
  }

  fun parseGitHubReleaseJson(
    rawJson: String,
    companionManifestJson: String? = null,
    companionChecksumText: String? = null
  ): ApkMetadataParseResult {
    if (!companionManifestJson.isNullOrBlank()) {
      val fromManifest = parseManifestJson(companionManifestJson)
      if (fromManifest is ApkMetadataParseResult.Valid || fromManifest is ApkMetadataParseResult.Invalid) {
        return fromManifest
      }
    }

    val obj = try {
      JSONObject(rawJson)
    } catch (_: Exception) {
      return ApkMetadataParseResult.Invalid("invalid_json")
    }

    val tagName = obj.optString("tag_name", "").trim()
    val releaseBody = obj.optString("body", "")
    val assets = obj.optJSONArray("assets")
      ?: return ApkMetadataParseResult.MissingMetadata("missing_apk_url", tagName)

    var apkUrl = ""
    var apkDigest = ""
    var apkSize = 0L

    for (i in 0 until assets.length()) {
      val asset = assets.optJSONObject(i) ?: continue
      val name = asset.optString("name", "").trim()
      if (!name.endsWith(".apk", ignoreCase = true)) continue
      val downloadUrl = asset.optString("browser_download_url", "").trim()
      if (downloadUrl.isEmpty()) continue
      val preferred = name.equals("Filmsammlung.apk", ignoreCase = true)
      if (apkUrl.isEmpty() || preferred) {
        apkUrl = downloadUrl
        apkDigest = asset.optString("digest", "").trim()
        apkSize = asset.optLong("size", 0L).coerceAtLeast(0L)
        if (preferred) break
      }
    }

    if (apkUrl.isEmpty()) {
      return ApkMetadataParseResult.MissingMetadata("missing_apk_url", tagName)
    }
    if (!isAllowedApkUrl(apkUrl)) {
      return ApkMetadataParseResult.Invalid("invalid_url")
    }

    val versionCode = BODY_VERSION_CODE_RE.find(releaseBody)?.groupValues?.getOrNull(1)?.toIntOrNull()
      ?: return ApkMetadataParseResult.MissingMetadata("missing_version_code", tagName)

    val sha256 = normalizeSha256(apkDigest)
      ?: extractSha256FromChecksumText(companionChecksumText)
      ?: BODY_SHA256_RE.find(releaseBody)?.groupValues?.getOrNull(1)?.lowercase(Locale.ROOT)
      ?: return ApkMetadataParseResult.MissingMetadata("missing_checksum", tagName)

    val versionName = tagName.removePrefix("v").removePrefix("V").trim().ifBlank { versionCode.toString() }

    return ApkMetadataParseResult.Valid(
      ApkUpdateCandidate(
        versionCode = versionCode,
        versionName = versionName,
        apkUrl = apkUrl,
        sha256 = sha256,
        releaseNotes = releaseBody.trim().take(1500),
        tagName = tagName,
        sizeBytes = apkSize,
        source = "github_release"
      )
    )
  }

  fun findReleaseAssetUrl(rawReleaseJson: String, matcher: (String) -> Boolean): String? {
    val obj = try {
      JSONObject(rawReleaseJson)
    } catch (_: Exception) {
      return null
    }
    val assets = obj.optJSONArray("assets") ?: return null
    for (i in 0 until assets.length()) {
      val asset = assets.optJSONObject(i) ?: continue
      val name = asset.optString("name", "").trim()
      val url = asset.optString("browser_download_url", "").trim()
      if (matcher(name) && isAllowedApkUrl(url)) {
        return url
      }
    }
    return null
  }
}
