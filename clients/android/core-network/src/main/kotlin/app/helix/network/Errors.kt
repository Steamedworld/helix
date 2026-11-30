package app.helix.network

/** Structured API failures. Messages are safe to show; none contain credentials. */
sealed class ApiException(message: String, cause: Throwable? = null) : Exception(message, cause) {
    /** 401 that survived a refresh attempt, or a refresh that ended the session. The user must sign in again. */
    class SessionEnded : ApiException("Your session has ended. Please sign in again.")
    class Unauthorized(message: String) : ApiException(message)
    class Forbidden(message: String, val code: String? = null) : ApiException(message)
    class NotFound(message: String) : ApiException(message)
    /** 409: the Home refused a write because the resource changed elsewhere. [body] is the Home's error envelope. */
    class Conflict(val code: String?, message: String, val body: String) : ApiException(message)
    class RateLimited(val retryAfterSeconds: Long?) : ApiException("Too many attempts. Please wait and try again.")
    class Server(val status: Int, message: String) : ApiException(message)
    class Client(val status: Int, message: String, val code: String? = null) : ApiException(message)
    class Offline(cause: Throwable) : ApiException("Can't reach your Home. Check your connection.", cause)
    class Timeout(cause: Throwable) : ApiException("Your Home took too long to respond.", cause)
    class Protocol(message: String) : ApiException(message)
    class InsecureAddress(message: String) : ApiException(message)
    class Incompatible(val serverVersion: Int, val minimum: Int) :
        ApiException("This Home is not compatible with this version of the app.")
}
