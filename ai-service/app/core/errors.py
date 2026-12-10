"""Typed processing errors mapped to HTTP responses with stable codes."""


class ProcessingError(Exception):
    """An expected, explainable failure (bad document, provider unavailable, ...)."""

    def __init__(self, code: str, message: str, status_code: int = 422):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


class ProviderUnavailable(ProcessingError):
    def __init__(self, message: str = "AI provider is not configured"):
        super().__init__("PROVIDER_UNAVAILABLE", message, 503)


class ProviderError(ProcessingError):
    def __init__(self, message: str):
        super().__init__("PROVIDER_ERROR", message, 502)
