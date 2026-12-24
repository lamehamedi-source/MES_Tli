import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// Image processing shared by the app and the tests: green sticker detection, corner markers, panel fit,
// zones, close-up scale, defect outline measurements, training labels, and the 3D scan (structure from motion,
// bundle adjustment, freeform panel surface). It is written against the OpenCV Java
// API: the app supplies OpenCV for Android at run time, the tests use the desktop build.
plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.kotlin.plugin.serialization")
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    compileOnly("org.openpnp:opencv:4.9.0-0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-core:1.9.0")
    testImplementation("org.openpnp:opencv:4.9.0-0")
    testImplementation("junit:junit:4.13.2")
}

tasks.test {
    testLogging { events("passed", "failed"); showStandardStreams = true }
}
