import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
    alias(libs.plugins.ktlint)
}

val localProperties =
    Properties().apply {
        rootProject
            .file("local.properties")
            .takeIf { it.exists() }
            ?.inputStream()
            ?.use(::load)
    }

fun localProp(
    name: String,
    fallback: String,
): String = localProperties.getProperty(name, fallback)

val releaseKeystorePath = providers.environmentVariable("MOBILE_KEYSTORE_PATH").orNull
val releaseKeystorePassword = providers.environmentVariable("MOBILE_KEYSTORE_PASSWORD").orNull
val releaseKeyAlias = providers.environmentVariable("MOBILE_KEY_ALIAS").orNull
val releaseKeyPassword = providers.environmentVariable("MOBILE_KEY_PASSWORD").orNull
val releaseApiBaseUrl = providers.environmentVariable("MOBILE_API_BASE_URL").orNull ?: "https://api.SEUDOMINIO"
val releaseAuthBaseUrl = providers.environmentVariable("MOBILE_AUTH_BASE_URL").orNull ?: "https://auth.SEUDOMINIO"
// Opcional: vazio, o app deduz o endereço do MCP do endereço do Auth (`mcpPublicUrl`).
val releaseMcpPublicUrl = providers.environmentVariable("MOBILE_MCP_PUBLIC_URL").orNull.orEmpty()
val hasReleaseSigning =
    listOf(
        releaseKeystorePath,
        releaseKeystorePassword,
        releaseKeyAlias,
        releaseKeyPassword,
    ).all { !it.isNullOrBlank() }
val hasProductionUrls =
    listOf(releaseApiBaseUrl, releaseAuthBaseUrl).all {
        it.startsWith("https://") && !it.contains("SEUDOMINIO")
    }

// O `scripts/mobile/release.sh` passa uma versão nova a cada build, para o APK instalar por cima do anterior.
val appVersionCode = providers.gradleProperty("braid.versionCode").orNull?.toInt() ?: 1
val appVersionName = providers.gradleProperty("braid.versionName").orNull ?: "0.1.0"

fun buildConfigString(value: String): String = "\"${value.replace("\\", "\\\\").replace("\"", "\\\"")}\""

android {
    namespace = "app.braid.mobile"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "app.braid.mobile"
        minSdk = 26
        targetSdk = 37
        versionCode = appVersionCode
        versionName = appVersionName

        vectorDrawables.useSupportLibrary = true
    }

    signingConfigs {
        create("release") {
            if (hasReleaseSigning) {
                storeFile = file(requireNotNull(releaseKeystorePath))
                storePassword = requireNotNull(releaseKeystorePassword)
                keyAlias = requireNotNull(releaseKeyAlias)
                keyPassword = requireNotNull(releaseKeyPassword)
            }
        }
    }

    buildTypes {
        debug {
            // O app só fala com o Auth, que confere o bearer e repassa `/api/*` à API com o crachá (ADR 0070): a API recusa
            // com 401 quem chega direto na porta dela, por isso não há um endereço próprio para ela aqui.
            val debugAuthUrl = localProp("braid.authUrl", "http://localhost:3002")
            buildConfigField("String", "API_BASE_URL", buildConfigString(debugAuthUrl))
            buildConfigField("String", "AUTH_BASE_URL", buildConfigString(debugAuthUrl))
            buildConfigField("String", "MCP_PUBLIC_URL", buildConfigString(localProp("braid.mcpUrl", "")))
        }
        release {
            isMinifyEnabled = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            buildConfigField("String", "API_BASE_URL", buildConfigString(releaseApiBaseUrl))
            buildConfigField("String", "AUTH_BASE_URL", buildConfigString(releaseAuthBaseUrl))
            buildConfigField("String", "MCP_PUBLIC_URL", buildConfigString(releaseMcpPublicUrl))
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

tasks.register("verifyReleaseSigning") {
    doLast {
        if (!hasReleaseSigning) {
            throw GradleException(
                "Release signing is not configured. Set MOBILE_KEYSTORE_PATH, " +
                    "MOBILE_KEYSTORE_PASSWORD, MOBILE_KEY_ALIAS and MOBILE_KEY_PASSWORD.",
            )
        }
    }
}

tasks.register("verifyReleaseProductionUrls") {
    doLast {
        if (!hasProductionUrls) {
            throw GradleException(
                "Release URLs are not configured. Set MOBILE_API_BASE_URL and " +
                    "MOBILE_AUTH_BASE_URL to HTTPS production URLs.",
            )
        }
    }
}

tasks.configureEach {
    if (name == "assembleRelease") {
        dependsOn("verifyReleaseSigning", "verifyReleaseProductionUrls")
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

// O Hilt 2.61 traz um leitor de metadados que só vai até o Kotlin 2.4 (https://github.com/google/dagger/issues/5415).
// O processador usa o da versão do Kotlin do projeto; pode sair quando o Hilt acompanhar.
configurations.configureEach {
    if (name.startsWith("ksp") || name.startsWith("hiltAnnotationProcessor")) {
        resolutionStrategy.force(libs.kotlin.metadata.jvm)
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    debugImplementation(libs.androidx.compose.ui.tooling)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)

    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    implementation(libs.hilt.navigation.compose)

    implementation(libs.retrofit)
    implementation(libs.retrofit.converter.kotlin.serialization)
    implementation(libs.okhttp)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    debugImplementation(libs.okhttp.logging)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.datetime)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.tink.android)
    implementation(libs.androidx.work.runtime.ktx)

    testImplementation(libs.junit)
    testImplementation(libs.turbine)
    testImplementation(libs.kotlinx.coroutines.android)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}
