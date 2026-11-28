FROM node:23-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates python3 make g++ bzip2 && rm -rf /var/lib/apt/lists/*
RUN git config --global url."https://github.com/".insteadOf ssh://git@github.com/ \
 && git config --global --add url."https://github.com/".insteadOf git@github.com: \
 && git config --global --add url."https://github.com/".insteadOf git+ssh://git@github.com/
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
WORKDIR /app/bot-source
RUN npm install --omit=dev --legacy-peer-deps
WORKDIR /app
ENV NODE_ENV=production
EXPOSE 8080
CMD ["npm", "start"]
