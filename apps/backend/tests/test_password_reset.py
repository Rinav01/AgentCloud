import hashlib
import uuid
import unittest
from datetime import timedelta
from unittest.mock import AsyncMock, MagicMock

from fastapi import HTTPException

try:
    from apps.backend.core.security import create_access_token, decode_access_token, hash_password, verify_password
    from apps.backend.models.user import User
    from apps.backend.routers.auth_routes import forgot_password, reset_password
    from apps.backend.schemas.auth import ForgotPasswordRequest, ResetPasswordRequest
except ModuleNotFoundError:
    from core.security import create_access_token, decode_access_token, hash_password, verify_password
    from models.user import User
    from routers.auth_routes import forgot_password, reset_password
    from schemas.auth import ForgotPasswordRequest, ResetPasswordRequest


class PasswordResetTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.user_id = uuid.uuid4()
        self.user = User(
            id=self.user_id,
            email="alice@example.com",
            username="alice",
            hashed_password=hash_password("OldPassword123!"),
            is_active=True,
        )

    async def test_forgot_password_never_exposes_token_in_http_response(self):
        mock_db = AsyncMock()
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = self.user
        mock_db.execute.return_value = mock_result

        req = ForgotPasswordRequest(email="alice@example.com")
        res = await forgot_password(req, mock_db)

        self.assertIn("alice@example.com", res.message)
        # P0-7: reset_token & reset_url must never be disclosed in HTTP responses
        self.assertIsNone(res.reset_token)
        self.assertIsNone(res.reset_url)

    async def test_forgot_password_unknown_email_returns_safe_message(self):
        mock_db = AsyncMock()
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = mock_result

        req = ForgotPasswordRequest(email="unknown@example.com")
        res = await forgot_password(req, mock_db)

        self.assertIn("unknown@example.com", res.message)
        self.assertIsNone(res.reset_token)
        self.assertIsNone(res.reset_url)

    async def test_reset_password_success(self):
        mock_db = AsyncMock()
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = self.user
        mock_db.execute.return_value = mock_result

        pwh = hashlib.sha256(self.user.hashed_password.encode("utf-8")).hexdigest()[:16]
        token = create_access_token(
            subject=str(self.user_id),
            expires_delta=timedelta(minutes=30),
            extra_claims={"purpose": "password_reset", "email": "alice@example.com", "pwh": pwh},
        )

        req_reset = ResetPasswordRequest(token=token, new_password="NewSuperPassword456!")
        res_reset = await reset_password(req_reset, mock_db)

        self.assertIn("successfully reset", res_reset.message)
        mock_db.commit.assert_called_once()
        mock_db.refresh.assert_called_once_with(self.user)

        # Confirm password hash was updated
        self.assertFalse(verify_password("OldPassword123!", self.user.hashed_password))
        self.assertTrue(verify_password("NewSuperPassword456!", self.user.hashed_password))

    async def test_reset_password_invalid_token(self):
        mock_db = AsyncMock()
        req_reset = ResetPasswordRequest(token="invalid-token-string", new_password="NewPassword123!")

        with self.assertRaises(HTTPException) as ctx:
            await reset_password(req_reset, mock_db)

        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("invalid or has expired", ctx.exception.detail)

    async def test_reset_password_wrong_token_purpose(self):
        mock_db = AsyncMock()
        # Generate normal access token with purpose="session"
        normal_token = create_access_token(
            subject=str(self.user_id),
            extra_claims={"purpose": "session"},
        )
        req_reset = ResetPasswordRequest(token=normal_token, new_password="NewPassword123!")

        with self.assertRaises(HTTPException) as ctx:
            await reset_password(req_reset, mock_db)

        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("not authorized for password recovery", ctx.exception.detail)


if __name__ == "__main__":
    unittest.main()
