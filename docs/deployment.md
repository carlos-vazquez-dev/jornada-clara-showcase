# Deployment and isolation between clients

The product is single-tenant in code on purpose: each client has its own database and its own running service. That
keeps one company's records apart from another's by construction, and it is what the deployment is built around.

## Shape

- **AWS, México region**: one shared instance, one shared PostgreSQL server (RDS) with **one database and one role per
  client**, object storage for backups.
- **One systemd service per client**, from a template unit, each with its own settings read from the parameter store.
- **Cloudflare Tunnel** in front: no inbound port is open on the instance, and each client has its own subdomain.
- **No SSH.** Server commands run through the cloud provider's session manager.

## Hardening that is tested

Tests read the unit files and the bootstrap script and assert, for example:

- a client's service cannot reach the instance metadata service, on either address, because its credentials could read
  every client's settings;
- every file the instance downloads is pinned by version and SHA-256 and checked before use, over HTTPS only, never
  piped into a shell;
- every script and unit the repository ships is installed by the bootstrap, so nothing exists only on paper;
- the backup is a daily timer in UTC that catches up a missed run, and a failed unit raises an alert carrying only the
  unit's name, the machine and the time.

## Operations as checked commands

Adding, removing, restoring and re-attaching a client, releasing a version and running a backup are commands with
tests, not manual steps. `verify-isolation` proves, on the real server, that one client's role cannot connect to
another client's database.

## Before the first client

The production gate is explicit: headers checked on the real host, isolation proven, a client's dump restored and
timed, a point-in-time restore and a rebuilt instance each timed, and one measured detection pass on the real database.
These run when the first deployment is made; they have not run yet.
