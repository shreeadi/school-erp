from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-based configuration for the AI service."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "development"
    # Restricted runtime role; Row-Level Security applies to every query.
    database_url: str = "postgresql://erp_app:erp_app_dev_password@localhost:5432/school_erp"
    # Shared secret with the NestJS API. Only the API may call this service.
    ai_service_token: str = "change-me-to-a-long-random-secret-at-least-32-chars"
    # Max age of a signed tenant context, in seconds.
    context_max_age_seconds: int = 60

    # Language model. With no key the service still works: the study assistant
    # answers with the best matching passages and summaries are left out.
    llm_provider: str = "anthropic"
    llm_model: str = "claude-opus-5-5"
    llm_api_key: str = ""
    # Override the API base URL (tests point this at a local stub).
    llm_api_url: str = ""
    # low suits short chat answers; raise it for deeper answers at more cost.
    llm_effort: str = "low"
    llm_max_tokens: int = 16000
    llm_timeout_seconds: float = 60.0

    # Embeddings: "local" (feature hashing, no network, the default) or "voyage".
    embedding_provider: str = "local"
    voyage_api_key: str = ""
    voyage_model: str = "voyage-3.5-lite"
    voyage_api_url: str = "https://api.voyageai.com/v1/embeddings"

    # Limits on what one document may contribute to the index.
    max_document_bytes: int = 25 * 1024 * 1024
    max_pages: int = 300
    max_chunks_per_document: int = 400


@lru_cache
def get_settings() -> Settings:
    return Settings()
