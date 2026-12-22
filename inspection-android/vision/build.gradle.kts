import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// Image processing shared by the app and the tests: green sticker detection, corner markers, panel fit,
// zones, close-up scale, defect outline measurements and training labels. It is written against the OpenCV Java
// API: the app supplies OpenCV for Android at run time, the tests use the desktop build.
plugins {
    id("org.jetbrains.kotlin.jvm")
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
    testImplementation("org.openpnp:opencv:4.9.0-0")
    testImplementation("junit:junit:4.13.2")
}

tasks.test {
    testLogging { events("passed", "failed"); showStandardStreams = true }
}
