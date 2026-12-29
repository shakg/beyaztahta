FROM node:24-alpine AS web
WORKDIR /src
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web ./
RUN npm run build

FROM golang:1.27-alpine AS server
WORKDIR /src
COPY apps/server/go.mod apps/server/go.sum ./
RUN go mod download
COPY apps/server ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /whiteb . && mkdir /data

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=server /whiteb /whiteb
COPY --from=server --chown=nonroot:nonroot /data /data
COPY --from=web /src/dist /web
ENV WEB_DIR=/web DB_PATH=/data/whiteb.db
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/whiteb"]
