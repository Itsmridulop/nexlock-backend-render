FROM node:20-alpine

RUN apk add --no-cache libc6-compat openssl

WORKDIR /app

# Install pnpm globally
RUN npm install -g pnpm@9

# Copy package config, lockfile and ORM files
COPY package.json pnpm-lock.yaml tsconfig.json ./
COPY prisma ./prisma/

# Install dependencies exactly as pinned in the lockfile
RUN pnpm install --frozen-lockfile

# Copy source files
COPY src ./src/

# Generate Prisma Client and compile TypeScript
RUN pnpm prisma generate
RUN pnpm run build

EXPOSE 5000

ENV NODE_ENV=production

CMD ["pnpm", "start"]
