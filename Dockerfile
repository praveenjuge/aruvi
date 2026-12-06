# syntax=docker/dockerfile:1.7
FROM oven/bun:1.4.5 AS build
WORKDIR /src
COPY package.json bun.lock ./
COPY apps/cli/package.json apps/cli/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/api/package.json packages/api/
COPY packages/core/package.json packages/core/
COPY apps/docs/package.json apps/docs/
COPY apps/e2e/package.json apps/e2e/
COPY tooling/scripts/package.json tooling/scripts/
# The root workspace too: the build scripts run on effect, a root dependency.
RUN bun install --frozen-lockfile --filter aruvi --filter '@aruvi/cli' --filter '@aruvi/server' --filter '@aruvi/web' --filter '@aruvi/core' --filter '@aruvi/api'
COPY . .
ARG TARGETARCH
ARG ARUVI_VERSION=dev
RUN case "$TARGETARCH" in \
      amd64) target=linux-x64 ;; \
      arm64) target=linux-arm64 ;; \
      *) echo "Unsupported architecture $TARGETARCH" && exit 1 ;; \
    esac \
 && ARUVI_VERSION="$ARUVI_VERSION" bun tooling/scripts/build.ts --target="$target" \
 && mv "dist/aruvi-$target" /aruvi \
 && mkdir -p /data

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /aruvi /usr/local/bin/aruvi
COPY --from=build --chown=nonroot:nonroot /data /data
ENV ARUVI_DATA_DIR=/data PORT=4100
VOLUME /data
EXPOSE 4100
# Distroless has no shell or curl, so the binary checks itself.
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 CMD ["/usr/local/bin/aruvi", "health"]
ENTRYPOINT ["/usr/local/bin/aruvi"]
CMD ["serve"]
