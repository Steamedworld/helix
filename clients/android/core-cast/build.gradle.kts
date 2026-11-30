plugins { kotlin("jvm"); kotlin("plugin.serialization") }
kotlin { jvmToolchain(21) }
dependencies {
    api(project(":core-data"))
    testImplementation(kotlin("test"))
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
}
tasks.test { useJUnitPlatform { excludeTags("real-home") } }
tasks.register<Test>("qualifyRealHome") {
    useJUnitPlatform { includeTags("real-home") }
    testClassesDirs = sourceSets["test"].output.classesDirs
    classpath = sourceSets["test"].runtimeClasspath
    listOf("URL", "ADMIN", "USER", "PASSWORD").forEach { environment("HELIX_QUALIFY_$it", System.getenv("HELIX_QUALIFY_$it") ?: "") }
    outputs.upToDateWhen { false }
}
