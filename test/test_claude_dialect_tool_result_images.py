"""Claude 方言：tool_result 里的图片不能丢（Claude Code 的 Read 读图就是这种形状）。"""

import asyncio
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.channels.openai_channel import get_gpt_payload
from core.dialects.claude import parse_claude_request

PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC"
IMAGE = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": PNG_B64}}
DATA_URL = f"data:image/png;base64,{PNG_B64}"


def _tool_use(tool_id):
    return {"type": "tool_use", "id": tool_id, "name": "Read", "input": {"file_path": "/tmp/pic.png"}}


def _tool_result(tool_id, content):
    return {"type": "tool_result", "tool_use_id": tool_id, "content": content}


def _body(tool_result_content, extra_blocks=()):
    return {
        "model": "claude-test",
        "max_tokens": 64,
        "messages": [
            {"role": "user", "content": "Read /tmp/pic.png"},
            {"role": "assistant", "content": [_tool_use("toolu_1")]},
            {"role": "user", "content": [_tool_result("toolu_1", tool_result_content), *extra_blocks]},
        ],
    }


def _parse(body):
    return asyncio.run(parse_claude_request(body, {}, {}))


def test_tool_result_image_moves_to_following_user_message():
    req = _parse(_body([{"type": "text", "text": "pic.png, 1x1"}, IMAGE]))
    tool, user = req.messages[-2], req.messages[-1]
    assert tool.role == "tool"
    assert tool.tool_call_id == "toolu_1"
    assert tool.content == "pic.png, 1x1"
    assert user.role == "user"
    assert [item.type for item in user.content] == ["text", "image_url"]
    assert "toolu_1" in user.content[0].text
    assert user.content[1].image_url.url == DATA_URL


def test_image_only_tool_result_gets_placeholder_text():
    req = _parse(_body([IMAGE]))
    tool, user = req.messages[-2], req.messages[-1]
    assert tool.role == "tool"
    assert tool.content == "[Image attached in the next message]"
    assert user.content[1].image_url.url == DATA_URL


def test_text_only_tool_result_is_unchanged():
    req = _parse(_body([{"type": "text", "text": "ok"}]))
    assert req.messages[-1].role == "tool"
    assert req.messages[-1].content == "ok"
    assert len(req.messages) == 3


def test_tool_images_come_before_user_text_in_same_message():
    req = _parse(_body([IMAGE], extra_blocks=[{"type": "text", "text": "What color is it?"}]))
    user = req.messages[-1]
    assert [item.type for item in user.content] == ["text", "image_url", "text"]
    assert user.content[2].text == "What color is it?"


def test_images_from_several_tool_results_go_after_all_tool_messages():
    body = {
        "model": "claude-test",
        "max_tokens": 64,
        "messages": [
            {"role": "user", "content": "Read both pictures"},
            {"role": "assistant", "content": [_tool_use("toolu_1"), _tool_use("toolu_2")]},
            {"role": "user", "content": [_tool_result("toolu_1", [IMAGE]), _tool_result("toolu_2", [IMAGE])]},
        ],
    }
    req = _parse(body)
    assert [m.role for m in req.messages[-3:]] == ["tool", "tool", "user"]
    user = req.messages[-1]
    assert [item.type for item in user.content] == ["text", "image_url", "text", "image_url"]
    assert "toolu_1" in user.content[0].text
    assert "toolu_2" in user.content[2].text


def test_openai_payload_sends_image_as_image_url_not_tool_text():
    req = _parse(_body([{"type": "text", "text": "pic.png, 1x1"}, IMAGE]))
    provider = {"base_url": "https://api.openai.com/v1", "model": ["claude-test"]}
    _, _, payload = asyncio.run(get_gpt_payload(req, "openai", provider))
    msgs = payload["messages"]
    tool_msg = next(m for m in msgs if m["role"] == "tool")
    assert tool_msg["content"] == "pic.png, 1x1"
    user_msg = msgs[msgs.index(tool_msg) + 1]
    assert user_msg["role"] == "user"
    assert any(part.get("type") == "image_url" for part in user_msg["content"])
