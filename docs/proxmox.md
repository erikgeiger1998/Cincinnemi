# Installing on Proxmox VE

This sets up Cincinnemi in its own unprivileged Debian 13 container, next to any media
server you already run. Replace `200`, storage names and paths with your own.

## 1. Create the container (on the Proxmox host)

Find the current template name, then download it:

```bash
pveam update && pveam available --section system | grep debian-13
```

```bash
pveam download local <template-name>
```

```bash
pct create 200 local:vztmpl/<template-name> \
  --hostname cincinnemi --unprivileged 1 --features nesting=1 \
  --cores 4 --memory 4096 --rootfs local-lvm:32 \
  --net0 name=eth0,bridge=vmbr0,ip=dhcp --onboot 1 --password
```

Converting video uses temporary disk space, up to roughly the size of each film being
watched. Make the root disk large enough for your largest files.

## 2. Share your media, read-only

If another container already uses the media, `pct config <its id>` shows its `mp0` line.

```bash
pct set 200 -mp0 /path/to/media/on/host,mp=/media,ro=1
```

```bash
pct start 200
```

An unprivileged container can only read files that are readable by "others" on the host,
unless you configure user ID mapping.

## 3. Copy the project into the container

Inside the container:

```bash
apt-get update && apt-get install -y git
```

```bash
git clone https://github.com/erikgeiger1998/cincinnemi.git /root/cincinnemi
```

To install changes you have not pushed, create an archive on your computer, in the folder above the project:

```bash
tar --exclude node_modules --exclude dist --exclude data -czf cincinnemi.tar.gz cincinnemi
```

```bash
scp cincinnemi.tar.gz root@<proxmox-host>:/root/
```

Then on the Proxmox host:

```bash
pct push 200 /root/cincinnemi.tar.gz /root/cincinnemi.tar.gz
```

```bash
pct exec 200 -- tar -xzf /root/cincinnemi.tar.gz -C /root
```

## 4. Install

Inside the container (`pct enter 200`):

```bash
bash /root/cincinnemi/deploy/install.sh
```

```bash
nano /etc/cincinnemi.env
```

```bash
systemctl restart cincinnemi
```

```bash
journalctl -u cincinnemi | grep 'setup code'
```

Open `http://<container-ip>:8484` **from your home network**, enter the setup code and
create the administrator account. Do this before exposing the server to the internet.

Then finish the setup in the app:

1. **Settings → Libraries**: check the folders, or choose them with **Add library**.
2. **Settings → Server**: add your TMDB key for covers and descriptions.
3. **Settings → People**: create a profile for everyone who will watch.

## Deleting films from the app (optional)

Cincinnemi only reads your media unless you allow more. To delete films under
**Settings → Storage**, share the folder without `ro=1`. On the Proxmox host:

```bash
pct set 200 -mp0 /path/to/media/on/host,mp=/media
```

The files must also be writable by the container's `cincinnemi` user. In an unprivileged
container that needs user ID mapping, or write permission for "others" on the host folders
that hold the films.

Inside the container, let the service write there:

```bash
mkdir -p /etc/systemd/system/cincinnemi.service.d
```

```bash
printf '[Service]\nReadWritePaths=/media\n' > /etc/systemd/system/cincinnemi.service.d/delete.conf
```

Restart the container from the host:

```bash
pct reboot 200
```

**Settings → Storage** marks folders that are still read-only.

## Graphics card acceleration (optional)

This shares an Intel or AMD graphics card with the container, so that it converts video
instead of the processor. Another container can keep using the same card.

On the Proxmox host, check which devices exist:

```bash
ls -l /dev/dri
```

Find the numbers of the `render` and `video` groups **inside the container**:

```bash
pct exec 200 -- getent group render video
```

Share the devices, putting those numbers after `gid=`. Use the device names you saw above.

```bash
pct set 200 -dev0 /dev/dri/renderD128,gid=<render-number> -dev1 /dev/dri/card1,gid=<video-number>
```

```bash
pct reboot 200
```

Open **Settings → Server**. It should say the graphics card is in use. If it does not,
run this inside the container and look for an `H264` line with `VAEntrypointEncSlice`:

```bash
runuser -u cincinnemi -- vainfo --display drm --device /dev/dri/renderD128
```

On some Intel processors encoding needs Debian's `intel-media-va-driver-non-free`
package, from the `non-free` software source.

## 5. Publish it on your domain

Put it behind a reverse proxy with HTTPS. Do not forward port 8484 from your router.
Once the proxy works, set `CINCINNEMI_TRUST_PROXY=1` and restart the service.
Start with a new subdomain, so your existing server keeps working while you compare.

### Caddy

```
cinema.example.com {
    reverse_proxy <container-ip>:8484
}
```

### nginx

```nginx
location / {
    proxy_pass http://<container-ip>:8484;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 600s;
}
```

### Nginx Proxy Manager

Add a proxy host pointing to the container's address and port 8484, request a
certificate, and enable "Force SSL".

If your domain is proxied through a CDN such as Cloudflare, check that its terms allow
video streaming on your plan.

## Updating

Inside the container:

```bash
git -C /root/cincinnemi pull
```

```bash
bash /root/cincinnemi/deploy/install.sh
```

Your settings and database are kept, and the database is first copied to
`/var/lib/cincinnemi/backups`.

## Backup and recovery

Back up `/var/lib/cincinnemi/cincinnemi.db*` and `secret.key` (stop the service first)
and `/etc/cincinnemi.env`. To reset a forgotten password:

```bash
cd /opt/cincinnemi && runuser -u cincinnemi -- env CINCINNEMI_DATA_DIR=/var/lib/cincinnemi /opt/cincinnemi-node/bin/node server/main.ts reset-password <username>
```
