package com.filmsammlung.chvklm

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ApkUpdateMetadataTest {
  private val validSha = "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0"

  @Test
  fun parseManifestJson_acceptsValidCandidate() {
    val json = """
      {
        "packageName": "com.filmsammlung.chvklm",
        "versionCode": 2,
        "versionName": "1.1",
        "apkUrl": "https://github.com/Filmsammlung/Filmsammlung-app/releases/download/v1.1/Filmsammlung.apk",
        "sha256": "${validSha.uppercase()}",
        "sizeBytes": 12345678,
        "tagName": "v1.1",
        "releaseNotes": "Bug fixes"
      }
    """.trimIndent()

    val result = ApkUpdateMetadata.parseManifestJson(json)
    assertTrue(result is ApkMetadataParseResult.Valid)
    val cand = (result as ApkMetadataParseResult.Valid).candidate
    assertEquals(2, cand.versionCode)
    assertEquals("1.1", cand.versionName)
    assertEquals(validSha, cand.sha256)
    assertTrue(ApkUpdateMetadata.isNewerVersion(cand.versionCode, 1))
    assertFalse(ApkUpdateMetadata.isNewerVersion(1, 1))
  }

  @Test
  fun parseManifestJson_rejectsMissingChecksumAndPackageMismatch() {
    val missingSha = """
      {
        "packageName": "com.filmsammlung.chvklm",
        "versionCode": 2,
        "apkUrl": "https://github.com/Filmsammlung/Filmsammlung-app/releases/download/v1.1/Filmsammlung.apk"
      }
    """.trimIndent()
    assertTrue(ApkUpdateMetadata.parseManifestJson(missingSha) is ApkMetadataParseResult.MissingMetadata)

    val wrongPkg = """
      {
        "packageName": "org.other.app",
        "versionCode": 2,
        "apkUrl": "https://github.com/Filmsammlung/Filmsammlung-app/releases/download/v1.1/Filmsammlung.apk",
        "sha256": "$validSha"
      }
    """.trimIndent()
    assertTrue(ApkUpdateMetadata.parseManifestJson(wrongPkg) is ApkMetadataParseResult.Invalid)
  }

  @Test
  fun parseManifestJson_rejectsNonHttpsOrDisallowedHost() {
    val httpJson = """
      {
        "packageName": "com.filmsammlung.chvklm",
        "versionCode": 2,
        "apkUrl": "http://github.com/Filmsammlung/Filmsammlung-app/releases/download/v1.1/Filmsammlung.apk",
        "sha256": "$validSha"
      }
    """.trimIndent()
    assertTrue(ApkUpdateMetadata.parseManifestJson(httpJson) is ApkMetadataParseResult.Invalid)

    val evilHost = """
      {
        "packageName": "com.filmsammlung.chvklm",
        "versionCode": 2,
        "apkUrl": "https://evil.example.com/Filmsammlung.apk",
        "sha256": "$validSha"
      }
    """.trimIndent()
    assertTrue(ApkUpdateMetadata.parseManifestJson(evilHost) is ApkMetadataParseResult.Invalid)
  }

  @Test
  fun parseGitHubReleaseJson_acceptsDigestAndRejectsMissingMetadata() {
    val validRelease = """
      {
        "tag_name": "v1.2",
        "body": "versionCode: 3\nFixes",
        "assets": [
          {
            "name": "Filmsammlung.apk",
            "size": 10000,
            "digest": "sha256:$validSha",
            "browser_download_url": "https://github.com/Filmsammlung/Filmsammlung-app/releases/download/v1.2/Filmsammlung.apk"
          }
        ]
      }
    """.trimIndent()
    val parsed = ApkUpdateMetadata.parseGitHubReleaseJson(validRelease)
    assertTrue(parsed is ApkMetadataParseResult.Valid)
    val cand = (parsed as ApkMetadataParseResult.Valid).candidate
    assertEquals(3, cand.versionCode)
    assertEquals("1.2", cand.versionName)
    assertEquals(validSha, cand.sha256)

    val missingCode = """
      {
        "tag_name": "v1.2",
        "body": "No version code here",
        "assets": [
          {
            "name": "Filmsammlung.apk",
            "digest": "sha256:$validSha",
            "browser_download_url": "https://github.com/Filmsammlung/Filmsammlung-app/releases/download/v1.2/Filmsammlung.apk"
          }
        ]
      }
    """.trimIndent()
    assertTrue(ApkUpdateMetadata.parseGitHubReleaseJson(missingCode) is ApkMetadataParseResult.MissingMetadata)
  }

  @Test
  fun verifySha256_isCaseInsensitiveAndRejectsMismatch() {
    assertTrue(ApkUpdateMetadata.verifySha256(validSha, validSha.uppercase()))
    assertFalse(ApkUpdateMetadata.verifySha256(validSha, "0".repeat(64)))
    assertFalse(ApkUpdateMetadata.verifySha256("not-a-hash", validSha))
  }

  @Test
  fun defaultManifestUrlAndVersionComparisonEdgeCases() {
    assertTrue(ApkUpdateMetadata.isAllowedApkUrl(ApkUpdateMetadata.DEFAULT_MANIFEST_URL))
    assertTrue(ApkUpdateMetadata.DEFAULT_MANIFEST_URL.endsWith("/filmsammlung-update.json"))

    assertFalse(ApkUpdateMetadata.isAllowedApkUrl("https://user:pass@github.com/Filmsammlung/Filmsammlung-app/releases/latest/download/filmsammlung-update.json"))
    assertFalse(ApkUpdateMetadata.isAllowedApkUrl("https://github.com:8443/Filmsammlung/Filmsammlung-app/releases/latest/download/filmsammlung-update.json"))
    assertTrue(ApkUpdateMetadata.isAllowedApkUrl("https://github.com:443/Filmsammlung/Filmsammlung-app/releases/latest/download/filmsammlung-update.json"))

    assertFalse(ApkUpdateMetadata.isNewerVersion(0, 0))
    assertFalse(ApkUpdateMetadata.isNewerVersion(-2, 1))
    assertFalse(ApkUpdateMetadata.isNewerVersion(2, 2))
    assertFalse(ApkUpdateMetadata.isNewerVersion(1, 2))
    assertTrue(ApkUpdateMetadata.isNewerVersion(3, 2))
  }

  @Test
  fun classifyNetworkError_distinguishesRateLimitOfflineAndSecurityErrors() {
    assertEquals("rate_limited", ApkUpdateMetadata.classifyNetworkError(IllegalStateException("rate_limited")))
    assertEquals("rate_limited", ApkUpdateMetadata.classifyNetworkError(IllegalStateException("http_429")))
    assertEquals("offline", ApkUpdateMetadata.classifyNetworkError(java.net.UnknownHostException("no dns")))
    assertEquals("offline", ApkUpdateMetadata.classifyNetworkError(java.net.SocketTimeoutException("timeout")))
    assertEquals("invalid_url", ApkUpdateMetadata.classifyNetworkError(SecurityException("blocked host")))
    assertEquals("download_too_large", ApkUpdateMetadata.classifyNetworkError(IllegalStateException("download_too_large")))
    assertEquals("network_error", ApkUpdateMetadata.classifyNetworkError(IllegalStateException("http_500")))
  }

  @Test
  fun buildInstallIntent_usesScopedFileProviderUriAndRequiredFlags() {
    val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
    val updatesDir = java.io.File(context.cacheDir, "apk_updates").apply { mkdirs() }
    val apkFile = java.io.File(updatesDir, "update-2.apk").apply { writeBytes(byteArrayOf(0x50, 0x4B)) }

    val manager = ApkUpdateManager(
      context = context,
      activityProvider = { null },
      webViewProvider = { null }
    )
    val intent = manager.buildInstallIntent(apkFile)

    assertEquals(android.content.Intent.ACTION_VIEW, intent.action)
    assertEquals("application/vnd.android.package-archive", intent.type)
    assertTrue(
      "Expected FLAG_GRANT_READ_URI_PERMISSION",
      (intent.flags and android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0
    )
    assertTrue(
      "Expected FLAG_ACTIVITY_NEW_TASK",
      (intent.flags and android.content.Intent.FLAG_ACTIVITY_NEW_TASK) != 0
    )
    val dataUri = intent.data
    assertEquals("content", dataUri?.scheme)
    assertEquals("${context.packageName}.fileprovider", dataUri?.authority)
    assertEquals("/apk_updates/update-2.apk", dataUri?.path)
    assertEquals(dataUri, intent.clipData?.getItemAt(0)?.uri)

    val stateJson = org.json.JSONObject(manager.getStateJson())
    assertTrue("Expected explicit candidate key in state JSON", stateJson.has("candidate"))
    assertTrue("Expected null candidate when no update is staged", stateJson.isNull("candidate"))

    apkFile.delete()
  }
}
