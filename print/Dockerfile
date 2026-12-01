# Trippin' in the Trees print helper for a Brother HL-3040CN on the home network.
# Brother's Linux driver is 32-bit; it's downloaded from Brother when the image is built (not kept in the repository).
FROM node:20-bookworm-slim
RUN dpkg --add-architecture i386 && apt-get update && apt-get install -y --no-install-recommends \
      libc6:i386 ghostscript poppler-utils psutils a2ps file rpm2cpio cpio curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /tmp/br /var/spool/lpd/hl3040cn && cd /tmp/br \
    && curl -fsSL --retry 3 -o lpr.rpm https://download.brother.com/welcome/dlf005904/hl3040cnlpr-1.1.2-1.i386.rpm \
    && (cd / && rpm2cpio /tmp/br/lpr.rpm | cpio -idm --quiet) \
    && rm -rf /tmp/br \
    && echo '--- Brother driver files:' && find / -xdev \( -path /proc -o -path /sys \) -prune -o \( -iname '*hl3040cn*' -print \) 2>/dev/null \
    && for d in /opt/brother /usr/local/Brother; do [ -d "$d" ] && chmod -R a+rX "$d"; done; \
    for f in $(find / -xdev -path '*hl3040cn*/inf/br*rc' 2>/dev/null); do echo "--- $f"; sed -i 's/^PaperType=.*/PaperType=Letter/' "$f"; chmod a+rw "$f"; cat "$f"; done; \
    chmod -R a+rwX /var/spool/lpd; true
WORKDIR /app
COPY print/print.js /app/
ENV PORT=8631
EXPOSE 8631
USER 568:568
CMD ["node", "/app/print.js"]
