FROM node:22-alpine AS build
WORKDIR /app
COPY server/package*.json server/
COPY client/package*.json client/
RUN npm ci --prefix server && npm ci --prefix client
COPY . .
RUN npm run build --prefix client && npm run build --prefix server && npm prune --omit=dev --prefix server

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/data server/data
COPY --from=build /app/server/node_modules server/node_modules
COPY --from=build /app/server/package.json server/
COPY --from=build /app/client/dist client/dist
EXPOSE 8080
CMD ["node", "server/dist/index.js"]
