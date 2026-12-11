"""Chat model factory. Pick the provider with LLM_PROVIDER (groq | huggingface)."""

from langchain_core.language_models import BaseChatModel

from backend.config import get_settings


class LLMConfigError(RuntimeError):
    pass


def build_chat_model() -> BaseChatModel:
    settings = get_settings()
    provider = settings.llm_provider.lower()
    if provider == "groq":
        return _groq(settings)
    if provider == "huggingface":
        return _huggingface(settings)
    raise LLMConfigError(f"Unknown LLM_PROVIDER '{settings.llm_provider}'. Use 'groq' or 'huggingface'.")


def _groq(settings) -> BaseChatModel:
    from langchain_groq import ChatGroq

    if not settings.groq_api_key:
        raise LLMConfigError("GROQ_API_KEY is not set. Add it to .env.")
    return ChatGroq(
        model=settings.groq_model_id,
        api_key=settings.groq_api_key,
        temperature=settings.llm_temperature,
        max_tokens=settings.llm_max_new_tokens,
        # Free tier has a tokens-per-minute cap; the SDK waits and retries on 429.
        max_retries=4,
    )


def _huggingface(settings) -> BaseChatModel:
    from langchain_huggingface import ChatHuggingFace, HuggingFaceEndpoint

    if not settings.huggingfacehub_api_token:
        raise LLMConfigError("HUGGINGFACEHUB_API_TOKEN is not set. Add it to .env.")
    endpoint = HuggingFaceEndpoint(
        repo_id=settings.hf_model_id,
        task="text-generation",
        provider=settings.hf_provider,
        huggingfacehub_api_token=settings.huggingfacehub_api_token,
        temperature=settings.llm_temperature,
        max_new_tokens=settings.llm_max_new_tokens,
    )
    return ChatHuggingFace(llm=endpoint)
