// DynamoDB-backed route store. Items:  pk = TOKEN#<TOKEN>  { state, profileSlug, profilePublic }   pk = PROFILE#<slug>  { displayName, headline, links[], photoUrl, public }
// The AWS SDK v3 is provided by the Lambda Node.js 22 runtime; it is imported lazily so unit tests never need it.
export async function createDynamoStore({ tableName }) {
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, GetCommand } = await import('@aws-sdk/lib-dynamodb');
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const get = async (pk) => (await doc.send(new GetCommand({ TableName: tableName, Key: { pk }, ConsistentRead: false }))).Item || null;
  return {
    getRoute: (token) => get(`TOKEN#${token}`),
    getProfile: (slug) => get(`PROFILE#${slug}`),
  };
}
