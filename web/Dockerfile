FROM node:24-slim
WORKDIR /app
COPY package.json server.js mail.js disposable.txt ./
COPY public ./public
RUN mkdir var && chown node:node var
USER node
ENV PORT=8080 TRUST_PROXY=1 SECURE_COOKIES=1
VOLUME /app/var
EXPOSE 8080
CMD ["node", "server.js"]
