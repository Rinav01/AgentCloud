import os
import json
import logging
import time
from typing import Any, Dict, List, Tuple, Optional

logger = logging.getLogger("agentcloud.agent.llm_providers")

TOOLS_SCHEMA = [
    {
        "type": "function",
        "function": {
            "name": "list_files",
            "description": "List directory entries inside /workspace/repository. Returns a flat list of relative paths.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "Relative path inside the workspace to list. Defaults to '.'"}
                }
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "Read the content of a file inside the sandbox workspace.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "Relative path to the file inside the workspace."},
                    "max_lines": {"type": "integer", "description": "Maximum number of lines to read. Default 500."}
                },
                "required": ["path"]
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "search_files",
            "description": "Search for a regex pattern across files in the workspace.",
            "parameters": {
                "type": "object",
                "properties": {
                    "pattern": {"type": "string", "description": "Regex pattern to search for."},
                    "file_pattern": {"type": "string", "description": "Glob file pattern to restrict search. Default '*'."}
                },
                "required": ["pattern"]
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "write_file",
            "description": "Create or overwrite a file inside the sandbox workspace.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "Relative path of the file to write."},
                    "content": {"type": "string", "description": "Full content to write into the file."}
                },
                "required": ["path", "content"]
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "modify_file",
            "description": "Replace the first occurrence of a target string with a replacement string in a file.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "Relative path to the file."},
                    "target": {"type": "string", "description": "Exact string to find and replace."},
                    "replacement": {"type": "string", "description": "String to replace the target with."}
                },
                "required": ["path", "target", "replacement"]
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "delete_file",
            "description": "Delete a file from the sandbox workspace.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "Relative path of the file to delete."}
                },
                "required": ["path"]
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "run_command",
            "description": "Execute a shell command in the sandbox workspace directory.",
            "parameters": {
                "type": "object",
                "properties": {
                    "command": {"type": "string", "description": "Shell command to execute."},
                    "timeout": {"type": "integer", "description": "Timeout in seconds. Default 60."}
                },
                "required": ["command"]
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "git_diff",
            "description": "Return a unified diff of all changes made so far in the sandbox workspace.",
            "parameters": {
                "type": "object",
                "properties": {}
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "run_analyzer",
            "description": "Re-run the AgentCloud Deployment Readiness Analyzer. ALWAYS call this as your final action.",
            "parameters": {
                "type": "object",
                "properties": {}
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "submit_run_plan",
            "description": "Discovery only: submit how this repository should be built and started, with the repository files that prove it. Use workload_type 'unsupported' or 'ambiguous' when it cannot be run safely or its purpose is unclear.",
            "parameters": {
                "type": "object",
                "properties": {
                    "workload_type": {"type": "string", "description": "One of: web, tcp, udp, worker, cli, unsupported, ambiguous."},
                    "start_command": {"type": "string", "description": "Single shell command run from the repository root, e.g. 'cd server && python server.py'. Empty for unsupported/ambiguous."},
                    "build_commands": {"type": "string", "description": "Install/build commands, one per line. May be empty."},
                    "port": {"type": "integer", "description": "Port the web/tcp/udp service listens on. 0 if none."},
                    "evidence": {"type": "string", "description": "Repository file paths you read that justify the plan, one per line."},
                    "explanation": {"type": "string", "description": "Why the evidence supports this plan, or why the repository cannot be run."},
                    "expected_output": {"type": "string", "description": "Optional text the program prints when it works (used for worker/cli checks)."}
                },
                "required": ["workload_type", "evidence", "explanation"]
            }
        }
    }
]

class FunctionCall:
    def __init__(self, id: str, name: str, args: dict):
        self.id = id
        self.name = name
        self.args = args

class ProviderAdapter:
    def send_message(self, user_prompt: str, system_prompt: str = "") -> List[FunctionCall]:
        raise NotImplementedError

    def send_tool_results(self, tool_results: List[Dict[str, Any]]) -> List[FunctionCall]:
        raise NotImplementedError

class GeminiProvider(ProviderAdapter):
    def __init__(self, api_key: str, model_name: str | None = None):
        from google import genai
        from google.genai import types as genai_types
        self.client = genai.Client(api_key=api_key, http_options={"timeout": 60000})
        self.model_name = model_name or os.getenv("GEMINI_MODEL", "gemini-4-carbon")
        self.messages: List[Dict[str, Any]] = []
        
        logger.info("Active LLM Provider: GeminiProvider | Model: %s", self.model_name)
        
        self.tools = []
        Schema = genai_types.Schema
        Type = genai_types.Type
        FunctionDeclaration = genai_types.FunctionDeclaration
        Tool = genai_types.Tool
        
        funcs = []
        for t in TOOLS_SCHEMA:
            f = t["function"]
            props = f.get("parameters", {}).get("properties", {})
            properties = {}
            for k, v in props.items():
                raw_type = str(v.get("type", "string")).lower()
                typ = {
                    "string": Type.STRING,
                    "integer": Type.INTEGER,
                    "number": Type.NUMBER,
                    "boolean": Type.BOOLEAN,
                    "array": Type.ARRAY,
                    "object": Type.OBJECT,
                }.get(raw_type, Type.STRING)
                properties[k] = Schema(type=typ, description=v.get("description", ""))
            
            funcs.append(FunctionDeclaration(
                name=f["name"],
                description=f["description"],
                parameters=Schema(type=Type.OBJECT, properties=properties) if properties else Schema(type=Type.OBJECT, properties={})
            ))
            
        self.tools = [Tool(function_declarations=funcs)]
        self.chat = None

    def verify_connectivity(self) -> None:
        """Verify Gemini authentication and connectivity. Fails immediately on error."""
        try:
            self.client.models.generate_content(
                model=self.model_name,
                contents="ping"
            )
        except Exception as e:
            logger.error("Gemini authentication/connectivity verification failed: %s", e)
            raise RuntimeError(f"Gemini authentication or connectivity failed: {e}") from e
        
    def _execute_with_retry(self, action):
        max_retries = 3
        deadline = time.monotonic() + 15.0
        for attempt in range(max_retries):
            try:
                return action()
            except Exception as e:
                error_str = str(e)
                transient = any(
                    code in error_str
                    for code in ["429", "500", "502", "503", "504", "MALFORMED_FUNCTION_CALL", "function_call"]
                )
                if transient:
                    if attempt == max_retries - 1 or time.monotonic() >= deadline:
                        logger.error("Gemini API/tool-call failed after %d attempts: %s", max_retries, e)
                        raise e
                    sleep_time = min(2 ** (attempt + 1), 8.0, max(0.1, deadline - time.monotonic()))
                    logger.warning("Gemini transient/tool-call error (%s). Retrying in %.1fs...", e, sleep_time)
                    time.sleep(sleep_time)
                else:
                    raise e
                    
    def send_message(self, user_prompt: str, system_prompt: str = "") -> List[FunctionCall]:
        from google.genai import types as genai_types
        self.messages = []
        if system_prompt:
            self.messages.append({"role": "system", "content": system_prompt})
        self.messages.append({"role": "user", "content": user_prompt})

        self.chat = self.client.chats.create(
            model=self.model_name,
            config=genai_types.GenerateContentConfig(
                system_instruction=system_prompt,
                tools=self.tools,
                max_output_tokens=4096,
            )
        )
        response = self._execute_with_retry(lambda: self.chat.send_message(user_prompt))
        text_content = ""
        try:
            text_content = response.text or ""
        except Exception:
            pass
        self.messages.append({"role": "assistant", "content": text_content})
        return self._parse_response(response)
        
    def send_tool_results(self, tool_results: List[Dict[str, Any]]) -> List[FunctionCall]:
        from google.genai import types as genai_types
        parts = []
        for tr in tool_results:
            self.messages.append({
                "role": "tool",
                "tool_call_id": tr["id"],
                "content": str(tr["result"])
            })
            parts.append(genai_types.Part.from_function_response(
                name=tr["name"],
                response={"result": tr["result"]}
            ))
        response = self._execute_with_retry(lambda: self.chat.send_message(parts))
        text_content = ""
        try:
            text_content = response.text or ""
        except Exception:
            pass
        self.messages.append({"role": "assistant", "content": text_content})
        return self._parse_response(response)
        
    def _parse_response(self, response) -> List[FunctionCall]:
        calls = []
        if getattr(response, "function_calls", None):
            for i, fc in enumerate(response.function_calls):
                calls.append(FunctionCall(id=str(i), name=fc.name, args=dict(fc.args) if fc.args else {}))
            return calls

        # Fallback: extract plain-JSON tool call if model emitted JSON in text instead of native function_calls
        text = ""
        try:
            text = response.text or ""
        except Exception:
            text = ""
        return _parse_json_tool_calls_from_text(text)


def _parse_json_tool_calls_from_text(text: str) -> List[FunctionCall]:
    """Best-effort fallback parser for models emitting tool calls as plain JSON."""
    if not text:
        return []
    import re as _re
    for match in _re.finditer(r"```(?:json)?\s*(\{.*?\})\s*```|(\{[^{}]*\"(?:name|tool)\"[^{}]*\})", text, _re.DOTALL):
        raw = match.group(1) or match.group(2)
        if not raw:
            continue
        try:
            data = json.loads(raw)
        except Exception:
            continue
        if isinstance(data, dict):
            name = data.get("name") or data.get("tool")
            args = data.get("arguments") if isinstance(data.get("arguments"), dict) else data.get("args")
            if isinstance(name, str) and name:
                return [FunctionCall(id="json-0", name=name, args=args if isinstance(args, dict) else {})]
    return []

class OpenAIProvider(ProviderAdapter):
    def __init__(self, api_key: str, base_url: str = None, model_name: str = "gpt-4o"):
        from openai import OpenAI
        self.client = OpenAI(api_key=api_key, base_url=base_url, timeout=60.0)
        self.model_name = model_name
        self.messages = []
        
    def _execute_with_retry(self, action):
        max_retries = 3
        deadline = time.monotonic() + 15.0
        for attempt in range(max_retries):
            try:
                return action()
            except Exception as e:
                error_str = str(e)
                if any(code in error_str for code in ["429", "500", "502", "503", "504"]):
                    if attempt == max_retries - 1 or time.monotonic() >= deadline:
                        raise e
                    sleep_time = min(2 ** (attempt + 1), 8.0, max(0.1, deadline - time.monotonic()))
                    logger.warning("OpenAI/Groq Transient API error (%s). Retrying in %.1fs...", e, sleep_time)
                    time.sleep(sleep_time)
                else:
                    raise e

    def send_message(self, user_prompt: str, system_prompt: str = "") -> List[FunctionCall]:
        self.messages = []
        if system_prompt:
            self.messages.append({"role": "system", "content": system_prompt})
        self.messages.append({"role": "user", "content": user_prompt})
        
        response = self._execute_with_retry(lambda: self.client.chat.completions.create(
            model=self.model_name,
            messages=self.messages,
            tools=TOOLS_SCHEMA,
            tool_choice="auto",
            max_tokens=4096,
        ))
        
        msg = response.choices[0].message
        self.messages.append(msg)
        return self._parse_response(msg)
        
    def send_tool_results(self, tool_results: List[Dict[str, Any]]) -> List[FunctionCall]:
        for tr in tool_results:
            self.messages.append({
                "role": "tool",
                "tool_call_id": tr["id"],
                "content": str(tr["result"])
            })
            
        response = self._execute_with_retry(lambda: self.client.chat.completions.create(
            model=self.model_name,
            messages=self.messages,
            tools=TOOLS_SCHEMA,
            tool_choice="auto",
            max_tokens=4096,
        ))
        
        msg = response.choices[0].message
        self.messages.append(msg)
        return self._parse_response(msg)
        
    def _parse_response(self, msg) -> List[FunctionCall]:
        calls = []
        if msg.tool_calls:
            for tc in msg.tool_calls:
                args = {}
                if tc.function.arguments:
                    try:
                        args = json.loads(tc.function.arguments)
                    except json.JSONDecodeError:
                        args = {}
                calls.append(FunctionCall(id=tc.id, name=tc.function.name, args=args))
        return calls

def _decode_json_stream(text: str) -> List[Any]:
    """Decode every top-level JSON object/array in ``text``, skipping prose and fences."""
    decoder = json.JSONDecoder()
    items: List[Any] = []
    pos = 0
    while True:
        starts = [i for i in (text.find("{", pos), text.find("[", pos)) if i != -1]
        if not starts:
            break
        start = min(starts)
        try:
            obj, end = decoder.raw_decode(text, start)
        except json.JSONDecodeError:
            pos = start + 1
            continue
        items.extend(obj if isinstance(obj, list) else [obj])
        pos = end
    return items


class OllamaProvider(OpenAIProvider):
    """
    Local Ollama inference via the OpenAI-compatible REST API.

    Why a subclass rather than a plain OpenAIProvider?
    -------------------------------------------------------
    qwen2.5-coder (and many other Ollama-served models) do NOT populate
    the structured ``tool_calls`` field in the OpenAI-compat response.
    Instead, when the model decides to call a tool it returns a bare JSON
    object in the ``content`` field, e.g.::

        {"name": "list_files", "arguments": {"path": "."}}

    ``OllamaProvider`` overrides ``_parse_response`` to detect and parse
    that pattern, and ``send_tool_results`` to re-inject results in a way
    the model understands across multi-turn conversations.

    Prerequisites
    -------------
    * ``ollama serve``                  — starts the server on port 11434
    * ``ollama pull qwen2.5-coder:7b``  — or any tool-capable model

    Environment variables (optional overrides)
    ------------------------------------------
    OLLAMA_BASE_URL  — defaults to ``http://localhost:11434/v1``
    OLLAMA_MODEL     — defaults to ``qwen2.5-coder:7b``
    OLLAMA_TIMEOUT   — seconds per request, defaults to ``180``
    OLLAMA_TEMPERATURE — sampling temperature, defaults to ``0.2``
    OLLAMA_MAX_TOKENS — reply cap, defaults to ``2048``.  Small context
                       windows plus context-shift can otherwise let a model
                       generate indefinitely and stall the agent.
    """

    def __init__(self) -> None:
        base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434/v1")
        model    = os.getenv("OLLAMA_MODEL",    "qwen2.5-coder:7b")
        # OpenAI client requires a non-empty api_key; Ollama ignores its value
        super().__init__(api_key="ollama", base_url=base_url, model_name=model)
        self.client = self.client.with_options(
            timeout=float(os.getenv("OLLAMA_TIMEOUT", "180")), max_retries=0)
        self.max_tokens = int(os.getenv("OLLAMA_MAX_TOKENS", "2048"))
        # Low temperature: repairs should be repeatable (FlakiDock runs at 0)
        self.temperature = float(os.getenv("OLLAMA_TEMPERATURE", "0.2"))
        logger.info("OllamaProvider: model=%s  url=%s", model, base_url)

    # ------------------------------------------------------------------
    # Turn 1 — override send_message to keep history as plain dicts
    # ------------------------------------------------------------------

    def send_message(self, user_prompt: str, system_prompt: str = "") -> List[FunctionCall]:
        """
        Mirrors OpenAIProvider.send_message but stores the assistant reply
        as a plain ``{"role": "assistant", "content": ...}`` dict rather
        than a ``ChatCompletionMessage`` object.  This makes ``self.messages``
        homogeneous across all turns so Ollama never receives a mixed list.
        """
        self.messages = []
        if system_prompt:
            self.messages.append({"role": "system", "content": system_prompt})
        self.messages.append({"role": "user", "content": user_prompt})

        response = self._execute_with_retry(lambda: self.client.chat.completions.create(
            model=self.model_name,
            messages=self.messages,
            tools=TOOLS_SCHEMA,
            max_tokens=self.max_tokens,
            temperature=self.temperature,
        ))

        msg = response.choices[0].message
        # Store as plain dict — NOT the ChatCompletionMessage object
        self.messages.append({"role": "assistant", "content": msg.content or ""})
        return self._parse_response(msg)

    # ------------------------------------------------------------------
    # Response parsing — handle content-JSON tool calls
    # ------------------------------------------------------------------

    def _parse_response(self, msg) -> List[FunctionCall]:
        """
        qwen2.5-coder returns tool invocations as JSON inside ``content``
        rather than in the structured ``tool_calls`` field.

        Accepted content shapes
        -----------------------
        Single call::
            {"name": "list_files", "arguments": {"path": "."}}

        Array of calls (future-proofing)::
            [{"name": "list_files", "arguments": {"path": "."}}, ...]

        Several objects one after another (qwen2.5-coder does this, often
        one per line, sometimes inside ```json fences)::
            {"name": "search_files", ...}
            {"name": "read_file", ...}
        """
        # Prefer structured tool_calls if the model ever starts using them
        if msg.tool_calls:
            return super()._parse_response(msg)

        content = (msg.content or "").strip()
        if not content:
            return []

        try:
            parsed = json.loads(content)
        except json.JSONDecodeError:
            parsed = _decode_json_stream(content)
            if not parsed:
                # Plain text reply — no tool call intended
                logger.debug("OllamaProvider: non-JSON content, treating as plain text")
                return []

        # Normalise to a list so we can handle both shapes uniformly
        if isinstance(parsed, dict):
            parsed = [parsed]

        calls: List[FunctionCall] = []
        for i, item in enumerate(parsed):
            if not isinstance(item, dict):
                continue
            name = item.get("name") or item.get("function", {}).get("name", "")
            args = item.get("arguments") or item.get("parameters") or {}
            if not name:
                logger.warning("OllamaProvider: skipping malformed tool entry: %s", item)
                continue
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except json.JSONDecodeError:
                    args = {}
            calls.append(FunctionCall(id=f"ollama_{i}", name=name, args=args))

        if calls:
            logger.debug("OllamaProvider: parsed %d tool call(s) from content", len(calls))
        return calls

    # ------------------------------------------------------------------
    # Tool-result injection — keep conversation history consistent
    # ------------------------------------------------------------------

    def send_tool_results(self, tool_results: List[Dict[str, Any]]) -> List[FunctionCall]:
        """
        Injects tool results back into the conversation.

        Because Ollama emits tool calls as plain ``assistant`` content
        (not as ``tool_calls``), the prior assistant turn is already in
        ``self.messages`` as a plain content string.  We append each
        result as a ``user`` message so the model sees a clean Q→A→Q
        pattern that it was trained on, instead of the OpenAI-style
        ``tool`` role messages that confuse it.
        """
        for tr in tool_results:
            result_text = (
                f"Tool '{tr['name']}' result:\n{tr['result']}"
            )
            self.messages.append({"role": "user", "content": result_text})

        response = self._execute_with_retry(lambda: self.client.chat.completions.create(
            model=self.model_name,
            messages=self.messages,
            tools=TOOLS_SCHEMA,
            max_tokens=self.max_tokens,
            temperature=self.temperature,
        ))

        msg = response.choices[0].message
        # Record assistant reply in history (content may be JSON or plain text)
        self.messages.append({"role": "assistant", "content": msg.content or ""})
        return self._parse_response(msg)


def get_provider() -> Optional[ProviderAdapter]:
    provider_override = os.getenv("LLM_PROVIDER", "").strip().lower()

    if provider_override == "gemini":
        api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
        if not api_key:
            raise RuntimeError("LLM_PROVIDER is set to 'gemini', but neither GEMINI_API_KEY nor GOOGLE_API_KEY is configured.")
        provider = GeminiProvider(api_key=api_key)
        provider.verify_connectivity()
        return provider

    if provider_override == "openai":
        api_key = os.getenv("OPENAI_API_KEY")
        if not api_key:
            raise RuntimeError("LLM_PROVIDER is set to 'openai', but OPENAI_API_KEY is not configured.")
        logger.info("Using OpenAIProvider")
        return OpenAIProvider(
            api_key=api_key,
            model_name=os.getenv("OPENAI_MODEL", "gpt-4o"),
        )

    if provider_override == "ollama":
        logger.info("Using OllamaProvider")
        return OllamaProvider()

    # Priority if LLM_PROVIDER is not explicitly specified:
    if os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY"):
        api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
        provider = GeminiProvider(api_key=api_key)
        return provider

    if os.getenv("OPENAI_API_KEY"):
        logger.info("Using OpenAIProvider")
        return OpenAIProvider(
            api_key=os.getenv("OPENAI_API_KEY"),
            model_name="gpt-4o",
        )
    if os.getenv("GROQ_API_KEY"):
        logger.info("Using Groq (OpenAI-compatible)")
        return OpenAIProvider(
            api_key=os.getenv("GROQ_API_KEY"),
            base_url="https://api.groq.com/openai/v1",
            model_name=os.getenv("GROQ_MODEL", "qwen/qwen3.8-27b"),
        )
    # Local fallback — try Ollama if it's reachable
    try:
        import urllib.request as _ureq
        base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434/v1")
        _ureq.urlopen(f"{base_url}/models", timeout=2)  # nosec B310
        logger.info("Using OllamaProvider (local, no cloud key set)")
        return OllamaProvider()
    except Exception as _e:
        logger.warning(
            "Ollama not reachable (%s) — agent will run in dry-run mode", _e
        )
    return None
