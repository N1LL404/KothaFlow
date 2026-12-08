"""OS-backed secret storage. API keys never enter SQLite or renderer storage."""

from __future__ import annotations

import logging
from typing import Protocol

from .config import KEYRING_SERVICE, KEYRING_USERNAME

logger = logging.getLogger(__name__)


class SecretStoreError(RuntimeError):
    pass


class Secrets(Protocol):
    @property
    def available(self) -> bool: ...

    def has_key(self) -> bool: ...

    def get_key(self) -> str | None: ...

    def set_key(self, value: str) -> None: ...

    def delete_key(self) -> None: ...


class KeyringSecretStore:
    """Uses Windows Credential Manager through the keyring package."""

    def __init__(self) -> None:
        self._available: bool | None = None

    @property
    def available(self) -> bool:
        if self._available is not None:
            return self._available
        try:
            import keyring
            from keyring.backends.fail import Keyring as FailKeyring

            backend = keyring.get_keyring()
            self._available = not isinstance(backend, FailKeyring)
        except Exception:
            logger.warning("Secure credential storage is unavailable", exc_info=True)
            self._available = False
        return self._available

    def has_key(self) -> bool:
        return bool(self.get_key())

    def get_key(self) -> str | None:
        if not self.available:
            return None
        try:
            import keyring

            value = keyring.get_password(KEYRING_SERVICE, KEYRING_USERNAME)
            return value or None
        except Exception as error:
            logger.warning("Could not read the API key from the OS credential store")
            raise SecretStoreError(
                "Windows Credential Manager could not read the saved API key."
            ) from error

    def set_key(self, value: str) -> None:
        if not self.available:
            raise SecretStoreError(
                "Secure credential storage is unavailable. The API key was not saved."
            )
        value = value.strip()
        if not value:
            raise SecretStoreError("API key cannot be empty.")
        try:
            import keyring

            keyring.set_password(KEYRING_SERVICE, KEYRING_USERNAME, value)
        except Exception as error:
            logger.warning("Could not save the API key in the OS credential store")
            raise SecretStoreError(
                "Windows Credential Manager could not save the API key."
            ) from error

    def delete_key(self) -> None:
        if not self.available:
            return
        try:
            import keyring

            keyring.delete_password(KEYRING_SERVICE, KEYRING_USERNAME)
        except Exception:
            # Deleting an absent key is not an error.
            pass


class InMemorySecretStore:
    """Test and fallback implementation. Never persists a secret."""

    def __init__(self, value: str | None = None) -> None:
        self._value = value
        self._available = True

    @property
    def available(self) -> bool:
        return self._available

    def has_key(self) -> bool:
        return bool(self._value)

    def get_key(self) -> str | None:
        return self._value

    def set_key(self, value: str) -> None:
        self._value = value.strip() or None

    def delete_key(self) -> None:
        self._value = None
