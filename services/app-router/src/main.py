"""Entrypoint running the public app router (127.0.0.1:8081) and internal control API (:8082)."""

from __future__ import annotations

import asyncio
import logging

from aiohttp import web

from router import RouteTable, create_control_app, create_public_app
from settings import RouterSettings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


async def run_servers(settings: RouterSettings | None = None) -> None:
    settings = settings or RouterSettings.from_env()
    table = RouteTable()
    for _ in range(5):
        count = await table.rebuild_from_docker_tester(settings.docker_tester_url, settings.docker_tester_token)
        if count > 0:
            break
        await asyncio.sleep(1.0)

    public_app = create_public_app(settings, table)
    control_app = create_control_app(settings, table)

    public_runner = web.AppRunner(public_app, access_log=None)
    control_runner = web.AppRunner(control_app, access_log=None)

    await public_runner.setup()
    await control_runner.setup()

    public_site = web.TCPSite(public_runner, settings.listen_host, settings.listen_port)
    control_site = web.TCPSite(control_runner, settings.control_host, settings.control_port)

    await public_site.start()
    await control_site.start()
    logging.getLogger("agentcloud.app_router").info(
        "app-router listening on %s:%s (public) and %s:%s (control)",
        settings.listen_host,
        settings.listen_port,
        settings.control_host,
        settings.control_port,
    )

    try:
        while True:
            await asyncio.sleep(3600)
    finally:
        await public_runner.cleanup()
        await control_runner.cleanup()


if __name__ == "__main__":
    asyncio.run(run_servers())
