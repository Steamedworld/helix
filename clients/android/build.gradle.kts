buildscript {
    val withAndroid = providers.gradleProperty("withAndroid").isPresent
    repositories { mavenCentral(); gradlePluginPortal(); if (withAndroid) google() }
    dependencies { if (withAndroid) classpath("com.android.tools.build:gradle:8.7.3") }
}

plugins {
    kotlin("jvm") version "2.0.21" apply false
    kotlin("plugin.serialization") version "2.0.21" apply false
    kotlin("android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
}

subprojects {
    group = "app.helix"
    version = file("$rootDir/VERSION").readText().trim()
}
