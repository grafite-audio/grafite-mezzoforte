# Mezzoforte on a web server

Anyone can then use Mezzoforte by opening an address, with nothing to install. The server only hands
out files, 1.5 MB in all: the editor runs in the browser of the visitor, and scores never leave their computer.

These steps are for Apache 2.4. They were tried with version 2.4.58 on Linux.

## 1. Prepare the folder

On your computer, in a copy of the repository:

```sh
python3 tools/build_site.py
```

This makes `dist/site`, with the pages and an `.htaccess` file that holds the settings for Apache: file types,
the same protections as in the installed version, compression.

## 2. Choose the address

| | A name of its own, `mezzoforte.example.org` | A folder of a site you have, `example.org/mezzoforte/` |
| --- | --- | --- |
| Needs | A DNS record, a certificate for the new name, a virtual host | Nothing new |
| What browsers keep, such as safety copies and MIDI permission | Apart from your other pages | Shared with all the pages of the site |

A name of its own is better when several tools will live there. A folder is quicker to begin with.

HTTPS is necessary: without it, Chrome refuses MIDI keyboards and cannot save on the opened file.

## 3. Settings of Apache

Turn on `mod_headers`; `mod_deflate` makes the pages lighter. On Debian and Ubuntu:

```sh
sudo a2enmod headers deflate ssl
```

For **a name of its own**, add a virtual host, with your name and the paths of your certificate:

```apache
<VirtualHost *:80>
  ServerName mezzoforte.example.org
  Redirect permanent / https://mezzoforte.example.org/
</VirtualHost>

<VirtualHost *:443>
  ServerName mezzoforte.example.org
  DocumentRoot /var/www/mezzoforte
  SSLEngine on
  SSLCertificateFile /path/to/fullchain.pem
  SSLCertificateKeyFile /path/to/privkey.pem
  <Directory /var/www/mezzoforte>
    AllowOverride All
    Require all granted
  </Directory>
</VirtualHost>
```

For **a folder**, add only this to the virtual host that you have, with the path of the folder:

```apache
<Directory /var/www/html/mezzoforte>
  AllowOverride All
</Directory>
```

`AllowOverride All` matters: without it Apache ignores the `.htaccess` file, and the protections with it. Then:

```sh
sudo apachectl configtest && sudo apachectl graceful
```

## 4. Copy the files

```sh
rsync -av dist/site/ USER@SERVER:/var/www/mezzoforte/
```

Mind the slash after `site`: it copies what is inside the folder, with the hidden `.htaccess` file.

## 5. Check

```sh
curl -sI https://mezzoforte.example.org/ | grep -i content-security-policy
```

There must be an answer that begins with `content-security-policy: default-src 'none'`. No answer means that Apache
is not reading `.htaccess`: look at `AllowOverride`. An error 500 means that `mod_headers` is off. Then open the
page, choose an example and export a PDF.

`version.txt` on the site tells which version is there. To update, get the new version, then repeat steps 1 and 4.
