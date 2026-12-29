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
}
